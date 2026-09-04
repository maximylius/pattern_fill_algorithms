import { useCallback, useRef } from 'react';
import type { RefObject } from 'react';
import { createSvgShape } from '../VectorShape/svg_shape';
import type {
    Point, ShapeId, ShapeRings, ShapesDict, ShapeObjItem, ShapeRecord, OriginType,
} from '../../../types';

/** Coarse lattice-symmetry classification from the API's lattice display name -- good enough to
 *  gate the Repetition Pattern dropdown, not a rigorous symmetry classification (e.g. quad
 *  lattices are always treated as 'rectangular' even when their generation params happen to make
 *  them square). Cairo-Pentagon and Einstein tilings don't fit any of the 5 standard 2D crystal
 *  systems cleanly, so they're mapped to 'other' (only p1/p2/custom offered). */
export function apiLatticeNameToSymmetryType(latticeName: string | undefined | null): 'rectangular' | 'square' | 'hexagonal' | 'other' {
    const n = (latticeName || '').toLowerCase();
    if (n.includes('octagon')) return 'square';
    if (n.includes('quadrilateral')) return 'rectangular';
    if (n.includes('hexagon') || n.includes('triangle')) return 'hexagonal';
    return 'other';
}

export interface UseLatticeInsertionArgs {
    // drawInstance/getActiveContainer/getOrCreateShapeLayerGroup return untyped svg.js instances,
    // matching svg_shape.ts's own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    getOrCreateShapeLayerGroup: (layerId: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    latticeCellPositionsByShapeIdRef: RefObject<Record<ShapeId, [number, number, number][]>>;
    latticeSymmetryByShapeIdRef: RefObject<Record<ShapeId, 'rectangular' | 'square' | 'hexagonal' | 'other'>>;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    setLastLatticeId: (id: ShapeId) => void;
    setLastLatticeCenterId: (id: ShapeId) => void;
    /** Set by useStencilDetection.ts (auto-detected stencil shapes go straight into that layer)
     *  and consumed here by handleInsertCenterElementCb/handleInsertLatticeCb -- shared across the
     *  two hooks via this ref rather than each keeping its own copy. */
    candidateInsertTargetLayerIdRef: RefObject<string | undefined>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setLatticeElementParams: (value: any | ((prev: any) => any)) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
}

/** Lattice-cell insertion/materialization family: inserting a generated lattice (or just its
 *  center element) as one merged multi-subpath dumb-shape, and splitting a single (row, col) cell
 *  back out of an already-inserted lattice on demand (used by ShapeModule's bind-to-cell picker).
 *  Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up
 *  opportunistically whenever a handler is touched/self-contained). */
export function useLatticeInsertion(args: UseLatticeInsertionArgs) {
    const {
        drawInstance, getActiveContainer, getOrCreateShapeLayerGroup, shapesRef,
        latticeCellPositionsByShapeIdRef, latticeSymmetryByShapeIdRef,
        createShapes, setLastLatticeId, setLastLatticeCenterId,
        candidateInsertTargetLayerIdRef, setLatticeElementParams,
    } = args;
    // Purely internal to this hook -- confirmed by grep that nothing outside it ever read these
    // (P_Shapes.tsx only declared them and passed them straight through). Same narrowing already
    // done for useTransformHandles.ts's transient drag refs (ROADMAP.md's "continue the P_Shapes
    // refactor" ask).
    const cellParentLatticeIdRef = useRef<Record<ShapeId, ShapeId>>({});
    const latticeCellShapeCacheRef = useRef<Record<string, ShapeId>>({});

    const handleInsertLatticeAsDumbShapes = useCallback((polygons: number[][][][], latticeName: string, centerOnly?: boolean, cellPositions?: [number, number, number][], targetLayerIdOverride?: string, latticeArgs?: Record<string, unknown>, idOverride?: ShapeId) => {
        if (!drawInstance.current) return;

        const baseLabel = centerOnly
            ? latticeName.replace(/\s*Lattice\s*/i, '').trim() + ' Center'
            : latticeName;
        const toInsert = centerOnly ? polygons.slice(0, 1) : polygons;
        const toInsertPositions = centerOnly ? cellPositions?.slice(0, 1) : cellPositions;

        // One merged multi-subpath <path> for the whole lattice (fill-rule evenodd), same as
        // before -- NOT one <path> per cell. A large lattice can have hundreds of cells, and one
        // DOM element with many subpaths is cheap for the browser to paint (a single element,
        // one hit-testable region), while hundreds of separate <path> elements each carry their
        // own DOM node, style/attribute storage, and svg.js wrapper overhead. "Which cell is
        // this point in" is instead answered by findLatticeCellAtPoint (latticeCellIndex.ts)
        // against the geometry + row/col/sub metadata kept in latticeCellPositionsByShapeIdRef
        // below, not by giving every cell its own DOM element to hit-test against.
        const combinedShapeRings: ShapeRings = toInsert.map(rings => ({
            exterior: rings[0] as Point[],
            holes: rings.slice(1) as Point[][],
        }));

        // idOverride (ROADMAP_DATABASE.md File-menu Open): reuse the id a lattice shape was saved
        // under instead of always minting a fresh one -- otherwise anything that referenced this
        // lattice by id (e.g. a shape_module chain leaf) would end up with a dangling reference
        // after every reload, since the saved chain_node still points at the ORIGINAL id.
        const id = idOverride ?? `shape_${Date.now()}`;
        const container = targetLayerIdOverride ? getOrCreateShapeLayerGroup(targetLayerIdOverride) : getActiveContainer();
        const shapeInstance = createSvgShape(container, combinedShapeRings);
        (shapeInstance.node as SVGElement).classList.add('lattice-shape');
        if (toInsertPositions && toInsertPositions.length === combinedShapeRings.length) {
            latticeCellPositionsByShapeIdRef.current[id] = toInsertPositions;
        }
        latticeSymmetryByShapeIdRef.current[id] = apiLatticeNameToSymmetryType(latticeName);

        const shapeObjArr: ShapeObjItem[] = [{
            shapeInstance,
            shapeClass: 'dumb-shape',
            id,
            // labelBase (not label) so createShapes' existing nextShapeLabel auto-numbering
            // kicks in on a name collision -- was a fixed `label`, which every other shape type
            // gets auto-numbering for but this one bypassed entirely, so inserting the same
            // lattice type twice produced two identically-named shapes instead of "... 2".
            labelBase: baseLabel,
            // Recipe, not just baked geometry (ROADMAP_DATABASE.md) -- only attached when the
            // caller actually has the generator params on hand (the main "Insert Lattice"/
            // "Insert Center Element" buttons do; materializeLatticeCell's internal single-cell
            // split below doesn't, so that one stays origin-less, same as before).
            ...(latticeArgs ? { origin: { type: 'lattice' as const, latticeElementType: latticeName, args: latticeArgs, centerOnly: !!centerOnly } } : {}),
        }];

        if (shapeObjArr.length > 0) {
            const syntheticEvent = new MouseEvent('click');
            createShapes(syntheticEvent, shapeObjArr, 'action', targetLayerIdOverride);
            if (centerOnly) setLastLatticeCenterId(id);
            else setLastLatticeId(id);
        }
        return id;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef in P_Shapes.tsx
    }, []);

    /** Splits a single (row, col) cell out of an already-inserted lattice shape into its own real
     *  dumb-shape, exactly like the click-to-pick handler does for a canvas click -- used by the
     *  ShapeModule panel's "lattice + row/col" bind-to-cell picker so it can hand `bind_to_cell` a
     *  real shape id for the specific cell the row/col dropdowns (or centroid auto-match) landed
     *  on. Reuses (never re-creates) an already-split cell for the same (lattice, row, col), so
     *  browsing the dropdowns doesn't leave a trail of orphan shapes on the canvas. */
    const materializeLatticeCell = useCallback((latticeId: ShapeId, row: number, col: number): ShapeId | null => {
        const key = `${latticeId}:${row}:${col}`;
        const cachedId = latticeCellShapeCacheRef.current[key];
        if (cachedId && shapesRef.current[cachedId]) return cachedId;
        const positions = latticeCellPositionsByShapeIdRef.current[latticeId];
        const record: ShapeRecord | undefined = shapesRef.current[latticeId];
        if (!positions || !record) return null;
        const idx = positions.findIndex(p => p[0] === row && p[1] === col);
        if (idx < 0) return null;
        const rings = record.shapeInstance.rings;
        const cellRing = rings[idx];
        if (!cellRing) return null;
        const cellPolygon: number[][][] = [cellRing.exterior, ...cellRing.holes];
        const newId = handleInsertLatticeAsDumbShapes([cellPolygon], `${record.label ?? 'Lattice'} Cell`, false, [positions[idx]]);
        if (newId) {
            cellParentLatticeIdRef.current[newId] = latticeId;
            latticeCellShapeCacheRef.current[key] = newId;
        }
        return newId ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef in P_Shapes.tsx
    }, []);

    /** Reverse lookup for materializeLatticeCell / the click-to-pick handler: given a single-cell
     *  shape id that was split out of a lattice, returns which lattice + (row, col) it came from,
     *  so the ShapeModule panel can sync its row/col dropdowns after a canvas-click override. */
    const getLatticeCellForShapeId = useCallback((cellShapeId: ShapeId): { latticeId: ShapeId; row: number; col: number } | undefined => {
        const latticeId = cellParentLatticeIdRef.current[cellShapeId];
        if (!latticeId) return undefined;
        const pos = latticeCellPositionsByShapeIdRef.current[cellShapeId]?.[0];
        if (!pos) return undefined;
        return { latticeId, row: pos[0], col: pos[1] };
    }, [cellParentLatticeIdRef, latticeCellPositionsByShapeIdRef]);

    /** CreatePatternPanel's onUpdate callback -- just mirrors its edited args back into the local
     *  latticeElementParams state that seeds the panel's own form on next open. */
    const handleLatticeUpdate = useCallback((latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number }) => {
        setLatticeElementParams((prev: Record<string, unknown>) => ({ ...prev, ...latticeData }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleInsertCenterElementCb = useCallback((polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => {
        const targetLayerId = candidateInsertTargetLayerIdRef.current;
        candidateInsertTargetLayerIdRef.current = undefined;
        handleInsertLatticeAsDumbShapes(polygons, latticeName, true, cellPositions, targetLayerId, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleInsertLatticeCb = useCallback((polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => {
        const targetLayerId = candidateInsertTargetLayerIdRef.current;
        candidateInsertTargetLayerIdRef.current = undefined;
        handleInsertLatticeAsDumbShapes(polygons, latticeName, false, cellPositions, targetLayerId, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return {
        handleInsertLatticeAsDumbShapes, materializeLatticeCell, getLatticeCellForShapeId,
        handleLatticeUpdate, handleInsertCenterElementCb, handleInsertLatticeCb,
    };
}

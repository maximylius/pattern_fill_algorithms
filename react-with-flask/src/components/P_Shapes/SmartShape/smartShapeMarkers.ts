/** One draggable on-canvas marker for a center-offset triple (anchor / vanishing_point /
 *  concentric_offset). x/y are absolute SVG coordinates; onDrag takes the same and converts back
 *  to the stored factor-of-radius value internally. */
export type OffsetMarker = {
    key: string;
    label: string;
    x: number;
    y: number;
    onDrag: (canvasX: number, canvasY: number) => void;
    /** Ring-radius fractions (this shape's `rings` arg) and the outer-radius reference they're
     *  measured against — only set on the 'concentric_offset' marker, so OffsetPointsOverlay can
     *  show the ring borders funneling toward it live while it's being dragged. */
    ringFractions?: number[];
    rOuter?: number;
    /** Drag handler for the center-dots along the anchor→concentric_offset axis (set with
     *  ringFractions/rOuter). `i` indexes ringFractions; mouseX/Y are raw canvas coords, projected
     *  onto the axis internally. */
    onDragRing?: (i: number, mouseX: number, mouseY: number, startMouseX?: number, startMouseY?: number) => void;
};

/** One draggable cut-line handle, modeled on circle_sectors.py's apply_linear_cuts: each boundary
 *  in `cuts` (sorted descending, like the backend's `c_sorted`) is a line at offset
 *  p=(v*2-1)*radius from the true center, rotated by its `cut_angles` entry plus `cut_axis`.
 *  `index` is the position in that sorted order (cut_angles is indexed the same way), so writes
 *  must target it, not the raw `cuts` position. Approximate under large concentric_offset or
 *  non-zero rotation/scale/skew; fine for dragging, the backend recompute is authoritative. */
export type CutMarker = {
    key: string;
    index: number;
    /** Line endpoints (absolute SVG coords) on the outer circle. Dragging one rotates the cut
     *  (exploding cut_angles to a per-cut list) with the OTHER endpoint held fixed, which also
     *  shifts the `cuts` fraction; `onDragAngle` commits both in one step. */
    x1: number; y1: number;
    x2: number; y2: number;
    /** Midpoint (absolute SVG coords); dragging shifts the cut along its axis (`cuts` fraction). */
    mx: number; my: number;
    /** Shape's anchor (absolute SVG coords); CutOverlay pushes the handle circles further out
     *  from it for grabbability while the line stays at the true x1/y1/x2/y2/mx/my. */
    anchorX: number; anchorY: number;
    /** `endpointIndex` 0 = dragging (x1,y1) with (x2,y2) held fixed; 1 = the reverse. */
    onDragAngle: (canvasX: number, canvasY: number, endpointIndex: 0 | 1) => void;
    onDragPosition: (canvasX: number, canvasY: number) => void;
};

/** One draggable ring-radius handle, in the same anchor-relative frame as CutMarker/OffsetMarker:
 *  radius is `fraction * rOuter`, funneled toward `concentric_offset` with the same interpolation
 *  OffsetPointsOverlay uses. The drag math deliberately ignores the funnel (new fraction = plain
 *  distance-from-anchor / rOuter), so mid-drag tracking is approximate (also under global
 *  rotation/scale/skew); the committed result comes from the backend recompute. */
export type RingMarker = {
    key: string;
    index: number;
    /** Handle position (absolute SVG coords): straight "up" from the funneled ring center at the
     *  ring's radius, one shared angle so rings line up and differ from cut handles. */
    x: number;
    y: number;
    /** Funneled ring center (absolute SVG coords). RingHandleOverlay pushes the handle outward
     *  along center→(x,y) by fixed screen pixels so it sits outside the ring stroke. */
    centerX: number;
    centerY: number;
    onDrag: (canvasX: number, canvasY: number) => void;
};

/** A "+" add-boundary button at the point the new boundary would render. `centerX`/`centerY` is
 *  the shape's center; RingHandleOverlay pushes the button outward along center->marker (same
 *  `pushPx` as ringMarkers) so it sits outside the shape. */
export type AddMarker = {
    key: 'add-cut' | 'add-ring';
    x: number;
    y: number;
    centerX: number;
    centerY: number;
    onClick: () => void;
};

// ---------------------------------------------------------------------------
// Marker types above are computed in RAW generation space (the frame `anchor_x`/`anchor_y` live
// in), which differs from on-screen SVG space once a shape has a nonzero `positionOffset` (update
// mode; fresh inserts coincide by construction). These helpers translate a marker batch to canvas
// space for rendering and un-translate incoming drag/click coords before calling the marker's own
// handler, applied once where each marker type is reported up.
function offsetOffsetMarkers(markers: OffsetMarker[] | null, off: { x: number; y: number }): OffsetMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({
        ...m,
        x: m.x + off.x, y: m.y + off.y,
        onDrag: (cx, cy) => m.onDrag(cx - off.x, cy - off.y),
        ...(m.onDragRing ? { onDragRing: (i: number, mx: number, my: number, sx?: number, sy?: number) =>
            m.onDragRing!(i, mx - off.x, my - off.y, sx !== undefined ? sx - off.x : undefined, sy !== undefined ? sy - off.y : undefined) } : {}),
    }));
}
function offsetCutMarkers(markers: CutMarker[] | null, off: { x: number; y: number }): CutMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({
        ...m,
        x1: m.x1 + off.x, y1: m.y1 + off.y, x2: m.x2 + off.x, y2: m.y2 + off.y,
        mx: m.mx + off.x, my: m.my + off.y,
        anchorX: m.anchorX + off.x, anchorY: m.anchorY + off.y,
        onDragAngle: (cx, cy, i) => m.onDragAngle(cx - off.x, cy - off.y, i),
        onDragPosition: (cx, cy) => m.onDragPosition(cx - off.x, cy - off.y),
    }));
}
function offsetRingMarkers(markers: RingMarker[] | null, off: { x: number; y: number }): RingMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({
        ...m,
        x: m.x + off.x, y: m.y + off.y,
        centerX: m.centerX + off.x, centerY: m.centerY + off.y,
        onDrag: (cx, cy) => m.onDrag(cx - off.x, cy - off.y),
    }));
}
function offsetAddMarkers(markers: AddMarker[] | null, off: { x: number; y: number }): AddMarker[] | null {
    if (!markers || (off.x === 0 && off.y === 0)) return markers;
    return markers.map(m => ({ ...m, x: m.x + off.x, y: m.y + off.y, centerX: m.centerX + off.x, centerY: m.centerY + off.y }));
}
/** Wraps all four `on*MarkersChange` callbacks with the translation above. `positionOffset` is
 *  undefined for a not-yet-committed insert-mode shape. Call per render with the selected shape's
 *  offset and spread the result into SmartShapeForm's props instead of the raw setters. */
export function withMarkerPositionOffset(
    setters: {
        onOffsetMarkersChange?: (m: OffsetMarker[] | null) => void;
        onCutMarkersChange?: (m: CutMarker[] | null) => void;
        onRingMarkersChange?: (m: RingMarker[] | null) => void;
        onAddMarkersChange?: (m: AddMarker[] | null) => void;
    },
    positionOffset: { x: number; y: number } | undefined,
) {
    const off = positionOffset ?? { x: 0, y: 0 };
    return {
        onOffsetMarkersChange: (m: OffsetMarker[] | null) => setters.onOffsetMarkersChange?.(offsetOffsetMarkers(m, off)),
        onCutMarkersChange: (m: CutMarker[] | null) => setters.onCutMarkersChange?.(offsetCutMarkers(m, off)),
        onRingMarkersChange: (m: RingMarker[] | null) => setters.onRingMarkersChange?.(offsetRingMarkers(m, off)),
        onAddMarkersChange: (m: AddMarker[] | null) => setters.onAddMarkersChange?.(offsetAddMarkers(m, off)),
    };
}

/** Whether (x, y) lies inside any of the polygons ([exterior, ...holes] each); even-odd per ring. */
export function pointInPolygons(polys: number[][][][], x: number, y: number): boolean {
    const inRing = (ring: number[][]) => {
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    };
    return polys.some(poly => poly.length > 0 && inRing(poly[0]) && !poly.slice(1).some(inRing));
}

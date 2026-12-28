/** ROADMAP (direct ask: "when right clicking in the canvas it should also show a 'select...'
 *  option if elements are closeby. if one clicks that it shall show a dropdown with the different
 *  available elements (like anchor, vanishing point or concentric offset or other canvas
 *  elements"): a shared, plain registry any on-canvas HTML handle overlay (anchor/vanishing_point/
 *  concentric_offset markers today, `OffsetPointsOverlay.tsx` -- ring/cut handles are natural
 *  next additions using this exact same registry) can register its currently-rendered handles
 *  into, so `P_Shapes.tsx`'s right-click handler can ask "is anything interactive near this
 *  point?" without needing to know about every overlay component individually. Same
 *  register/unregister-by-id shape as `GlassButtonRefraction.tsx`'s own button registry -- an
 *  established precedent in this codebase for "many independent components share one lookup
 *  table, keyed by a caller-chosen id, no context/store needed."
 *
 *  Stores the LIVE DOM NODE, not a cached screen position -- these handles are repositioned
 *  imperatively every pan/zoom tick (`useLiveScreenHandles.ts`, direct DOM `style.transform`
 *  writes, deliberately outside React's render cycle for performance), so a position cached at
 *  registration time would go stale immediately. Reading `getBoundingClientRect()` at QUERY time
 *  (i.e. the moment of an actual right-click, a rare event) is correct and cheap -- no per-frame
 *  cost, unlike caching-and-invalidating would require. */

export interface RegisteredCanvasHandle {
    node: HTMLElement;
    label: string;
    /** Called when the user picks this handle from the "Select..." submenu -- expected to give
     *  some visible confirmation (e.g. a brief highlight pulse on the handle's own node), not
     *  necessarily a full "select" in the same sense as selecting a shape, since these handles are
     *  already visible whenever their owning overlay is mounted. */
    activate: () => void;
}

export interface NearbyCanvasHandle {
    label: string;
    activate: () => void;
}

const registry = new Map<string, RegisteredCanvasHandle>();

export function registerCanvasHandle(id: string, handle: RegisteredCanvasHandle): void {
    registry.set(id, handle);
}

export function unregisterCanvasHandle(id: string): void {
    registry.delete(id);
}

/** Screen-pixel radius within which a handle counts as "closeby" a right-click -- matches
 *  `OffsetPointsOverlay.tsx`'s own `HIT_TOLERANCE_PX` (the analogous "coincident enough to need
 *  disambiguating" radius already established there) rather than inventing a second number. */
export const NEARBY_HANDLE_RADIUS_PX = 14;

export function findNearbyCanvasHandles(clientX: number, clientY: number, radiusPx: number = NEARBY_HANDLE_RADIUS_PX): NearbyCanvasHandle[] {
    const found: NearbyCanvasHandle[] = [];
    for (const handle of registry.values()) {
        if (!handle.node.isConnected) continue; // Defensive -- a stale entry whose owner forgot to unregister on unmount.
        const rect = handle.node.getBoundingClientRect();
        const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
        const dx = cx - clientX, dy = cy - clientY;
        if (dx * dx + dy * dy <= radiusPx * radiusPx) found.push({ label: handle.label, activate: handle.activate });
    }
    return found;
}

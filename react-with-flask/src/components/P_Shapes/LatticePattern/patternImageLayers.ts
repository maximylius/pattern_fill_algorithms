import type { ImageLayerOption } from './CreatePatternPanel';

/** The image layers a pattern request must carry, keyed by layer id. A reactive input (or the source of a reactive channel) names the
 *  image layer it samples by id (`layer_id`); the backend can only sample layers it receives. Only the layers actually named anywhere in
 *  `referencedIn` (the face elements' shape data, the channels) are sent, as their pixels travel with the request. */
export interface PatternInputLayerPayload { anchor: [number, number]; resolution: [number, number]; dataUrl: string | null }

function collectLayerIds(value: unknown, out: Set<string>, depth = 0): void {
    if (value === null || typeof value !== 'object' || depth > 40) return;
    if (Array.isArray(value)) {
        // Geometry (arrays of numbers) cannot hold a layer id: skip it instead of walking every point.
        if (value.every(v => typeof v === 'number')) return;
        for (const v of value) collectLayerIds(v, out, depth + 1);
        return;
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (k === 'geom') continue;
        // `layer_id`: a reactive input's image; `image_layer`: the image a generator (the Voronoi lattice) is told to follow.
        if ((k === 'layer_id' || k === 'image_layer') && (typeof v === 'string' || typeof v === 'number')) out.add(String(v));
        else collectLayerIds(v, out, depth + 1);
    }
}

export function buildInputLayersPayload(imageLayers: ImageLayerOption[] | undefined, referencedIn: unknown[]): Record<string, PatternInputLayerPayload> {
    const named = new Set<string>();
    for (const r of referencedIn) collectLayerIds(r, named);
    const out: Record<string, PatternInputLayerPayload> = {};
    for (const l of imageLayers ?? []) {
        if (!named.has(String(l.id)) || !l.dataUrl || !l.imgW || !l.imgH) continue;
        out[String(l.id)] = { anchor: [l.svgX, l.svgY], resolution: [l.svgW / l.imgW, l.svgH / l.imgH], dataUrl: l.dataUrl };
    }
    return out;
}

/** Cheap stand-in for the payload in cache keys (the data URLs are large): which layers, where, how big. */
export function inputLayersSignature(payload: Record<string, PatternInputLayerPayload>): unknown {
    return Object.fromEntries(Object.entries(payload).map(([id, p]) => [id, [p.anchor, p.resolution, p.dataUrl?.length ?? 0]]));
}

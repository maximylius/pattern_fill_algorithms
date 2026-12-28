import { SMART_SHAPE_PATTERN_NAMES } from './patternGenerators';
import { useEffect, useSyncExternalStore } from 'react';
import { TbGeometry } from 'react-icons/tb';
import { GlassSpinner } from '../GlassForm/GlassSpinner';

/** A generator's default shape drawn as an icon: one definition used by the Browse modal, the toolbar button, the panel
 *  title and the quick-pick row, so a picked generator looks the same everywhere. The outline is generated once per
 *  generator with the backend defaults (a generator's default shape never changes) and kept for the session. */
const thumbs = new Map<string, string | null>();   // SVG path (10x10 viewBox); null while loading or when it can't be generated
const failedThumbs = new Set<string>();             // keys whose outline could not be generated (the generic icon stays; a spinner shows only while loading)
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(l => l());

function pathOfPolygons(polygons: number[][][][]): string | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const poly of polygons) for (const ring of poly) for (const [x, y] of ring) {
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const span = Math.max(maxX - minX, maxY - minY);
    if (!isFinite(span) || span <= 0) return null;
    const k = 8 / span, ox = 5 - ((minX + maxX) / 2) * k, oy = 5 - ((minY + maxY) / 2) * k;
    return polygons.map(poly => poly.map(ring =>
        'M' + ring.map(([x, y]) => `${(x * k + ox).toFixed(2)},${(y * k + oy).toFixed(2)}`).join('L') + 'Z').join('')).join('');
}

function ensureThumb(name: string, args: Record<string, unknown> = {}, channels: Record<string, unknown> = {}, key: string = name) {
    if (thumbs.has(key)) return;
    thumbs.set(key, null);
    fetch('/api/load-interface/smart-shapes/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shape_name: name, args, channels, reference_shapes: {} }),
    }).then(r => r.ok ? r.json() : null).then(data => {
        const d = data?.polygons?.length ? pathOfPolygons(data.polygons) : null;
        if (d) thumbs.set(key, d); else failedThumbs.add(key);
        notify();
    }).catch(() => { failedThumbs.add(key); notify(); });
}

/** `args`/`channels`/`cacheKey` draw a configured shape (a library shape) instead of the generator's defaults; `cacheKey` must be unique per configuration. */
export function useGeneratorThumb(name: string, args?: Record<string, unknown>, channels?: Record<string, unknown>, cacheKey?: string): string | null {
    const key = cacheKey ?? name;
    useEffect(() => { ensureThumb(name, args, channels, key); }, [name, key]);  // eslint-disable-line react-hooks/exhaustive-deps
    return useSyncExternalStore(
        (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        () => thumbs.get(key) ?? null,
    );
}

/** The generator's default shape, or the generic generator icon until it has loaded (or if it can't be generated). */
export function GeneratorIcon({ name, strokeWidth = SMART_SHAPE_PATTERN_NAMES.includes(name) ? 0.12 : 0.35, args, channels, cacheKey }: { name: string; strokeWidth?: number; args?: Record<string, unknown>; channels?: Record<string, unknown>; cacheKey?: string }) {
    const d = useGeneratorThumb(name, args, channels, cacheKey);
    const failed = useSyncExternalStore(
        (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
        () => failedThumbs.has(cacheKey ?? name),
    );
    if (!d) return failed ? <TbGeometry /> : <GlassSpinner style={{ width: '0.8em', height: '0.8em', borderWidth: '0.1em' }} />;
    return (
        <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
            <path d={d} fill="none" stroke="currentColor" strokeWidth={strokeWidth} fillRule="evenodd" />
        </svg>
    );
}

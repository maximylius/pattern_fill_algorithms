import { useEffect, useMemo, useState } from 'react';
import { TbCircleSquare } from 'react-icons/tb';
import { GlassSpinner } from '../GlassForm/GlassSpinner';
import type { LibraryItem } from '../../../stores/libraryStore';
import type { LibraryPatternPayload, MotifShape } from './patternMotif';

const glyphCache = new Map<string, Promise<number[][][][] | null>>();

/** The shapes of the pattern's motif as the /api/create-pattern request wants them: a recipe (smart / module) with its live centre, plain geometry otherwise. */
function motifShapesForRequest(shapes: MotifShape[]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const m of shapes) {
        if (m.origin?.type === 'smart' || m.origin?.type === 'module') {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const { exterior } of m.rings) for (const [x, y] of exterior) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
            out[m.id] = { id: m.id, label: m.label ?? m.id, shapeClass: m.shapeClass, origin: m.origin, ...(isFinite(minX) ? { center: [(minX + maxX) / 2, (minY + maxY) / 2] } : {}) };
        } else {
            out[m.id] = { id: m.id, label: m.label ?? m.id, shapeClass: m.shapeClass, geom: m.rings.map(({ exterior, holes }) => [exterior, ...holes]) };
        }
    }
    return out;
}

/** The saved pattern with its default settings, built on the same small tiling the lattice family icons use: 2 rows x 2 columns (triangle: 2 x 4). */
function loadPatternGlyph(item: LibraryItem<LibraryPatternPayload>): Promise<number[][][][] | null> {
    const key = `${item.id}:${item.updated_at ?? ''}`;
    let hit = glyphCache.get(key);
    if (!hit) {
        const pl = item.payload;
        if (!pl.lattice) { hit = Promise.resolve(null); }
        else {
            const triangle = /triangle/i.test(pl.lattice.name);
            const nrows = 2, ncols = triangle ? 4 : 2;
            const args: Record<string, unknown> = { ...pl.lattice.args, nrows, ncols, anchor_x: pl.lattice.pinned?.anchor_x ?? 0, anchor_y: pl.lattice.pinned?.anchor_y ?? 0 };
            if (pl.lattice.pinned && typeof args['scale'] === 'number') args['scale'] = (args['scale'] as number) * pl.lattice.pinned.scaleRatio;
            const customTransforms: Record<string, { rotation: number; reflect_angle: number | null }> = {};
            for (const t of pl.tiling.custom_transforms ?? []) {
                const ref = t.cellRef.trim().replace(/^#/, '');
                if (ref) customTransforms[ref] = { rotation: Number(t.rotation) || 0, reflect_angle: t.reflectAngle };
            }
            hit = fetch('/api/create-pattern', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    lattice: { name: pl.lattice.name, args, row_index: Math.floor(nrows / 2), col_index: Math.floor(ncols / 2), el_index: pl.lattice.el_index ?? 0 },
                    face_element_repetition: pl.motif.repetition, proj_meth: pl.tiling.proj_meth, seed: pl.tiling.seed,
                    repetition_group: pl.tiling.repetition_group, custom_transforms: pl.tiling.repetition_group === 'custom' ? customTransforms : undefined,
                    shapes: motifShapesForRequest(pl.motif.shapes), channels: pl.channels, output_layer_assignment: {},
                    preview: true, // an icon is not a pattern anyone keeps: not recorded
                }),
            }).then(r => r.json()).then(d => {
                if (!d.geoms_by_layer) return null;
                const all: number[][][][] = [];
                for (const layer of Object.values(d.geoms_by_layer) as { cells?: { polygons: number[][][][] }[] }[]) {
                    for (const cell of layer.cells ?? []) all.push(...cell.polygons);
                }
                return all.length ? all : null;
            }).catch(() => null);
        }
        glyphCache.set(key, hit);
    }
    return hit;
}

/** The icon of a saved pattern: the pattern itself with its default settings, as many tiles as the lattice icons show (2 x 2, triangle 2 x 4);
 *  a generic icon while it loads or if it cannot be built. */
export function PatternGlyph({ item }: { item: LibraryItem<LibraryPatternPayload> }) {
    const [polys, setPolys] = useState<number[][][][] | null>(null);
    const [done, setDone] = useState(false);
    useEffect(() => {
        let live = true;
        setDone(false);
        loadPatternGlyph(item).then(p => { if (live) { setPolys(p); setDone(true); } });
        return () => { live = false; };
    }, [item]);
    const drawn = useMemo(() => {
        if (!polys || polys.length === 0) return null;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        const d: string[] = [];
        for (const poly of polys) for (const ring of poly) {
            ring.forEach(([x, y], i) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); d.push(`${i ? 'L' : 'M'}${x} ${y}`); });
            d.push('Z');
        }
        const w = maxX - minX || 1, h = maxY - minY || 1, pad = Math.max(w, h) * 0.06;
        return { d: d.join(''), viewBox: `${minX - pad} ${minY - pad} ${w + 2 * pad} ${h + 2 * pad}` };
    }, [polys]);
    if (!drawn) return done ? <TbCircleSquare /> : <GlassSpinner style={{ width: '0.8em', height: '0.8em', borderWidth: '0.1em' }} />;
    return (
        <svg width="1em" height="1em" viewBox={drawn.viewBox} fill="currentColor" fillOpacity={0.35} fillRule="evenodd" stroke="currentColor" strokeWidth={0.2} strokeLinejoin="round">
            <path d={drawn.d} vectorEffect="non-scaling-stroke" />
        </svg>
    );
}

import { useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { cachedFetch } from '../apiCache';
import type { SmartShapesData, RandomizersData, ShapeParams } from '../components/P_Shapes/SmartShape/SmartShapeForm';

type PreGeneratedLattices = Record<string, { polygons: number[][][][]; centered_index: number }>;

/** Prefetches every app-data interface (smart shapes, randomizers, wiggle defaults, lattice
 *  elements) on mount so panels open instantly, plus sequentially pre-generates lattice
 *  geometries for the 5 default lattice types (one at a time, not `Promise.all` -- see the inline
 *  comment for why concurrent CPU-bound requests here were the real cause of a past "lattice load
 *  is slow at first" bug). Extracted verbatim out of P_Shapes.tsx as part of the "pull inline
 *  state/handlers out into category folders" pass. */
export function usePrefetchAppData(
    setPreloadedShapesData: (v: SmartShapesData | undefined) => void,
    setPreloadedRandomizersData: (v: RandomizersData | undefined) => void,
    setPreloadedWiggleDefaults: (v: ShapeParams | undefined) => void,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setPreloadedLatticesData: (v: Record<string, any> | undefined) => void,
    setPreGeneratedLattices: Dispatch<SetStateAction<PreGeneratedLattices>>,
    setApiError: (msg: string) => void,
) {
    useEffect(() => {
        cachedFetch<SmartShapesData>('/api/load-interface/smart-shapes').then(setPreloadedShapesData)
            .catch(e => { console.error(e); setApiError(`Failed to load smart shapes: ${e}`); });
        cachedFetch<RandomizersData>('/api/load-interface/randomizers').then(setPreloadedRandomizersData)
            .catch(e => { console.error(e); setApiError(`Failed to load randomizers: ${e}`); });
        cachedFetch<ShapeParams>('/api/load-interface/wiggle-params').then(setPreloadedWiggleDefaults)
            .catch(e => { console.error(e); setApiError(`Failed to load wiggle defaults: ${e}`); });
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        cachedFetch<Record<string, any>>('/api/load-interface/lattice-elements').then(setPreloadedLatticesData)
            .catch(e => { console.error(e); setApiError(`Failed to load lattice elements: ${e}`); });

        // Fetch lattice geometries for all types with default configurations — sequentially, not
        // via Promise.all. Firing all 5 concurrently on every single app load was the actual
        // cause of "lattice load is slow at first" (see CHANGELOG): AbortController-based
        // cancellation elsewhere only stops the client from waiting, never the server from still
        // computing, so a burst of concurrent CPU-bound requests just thrashes the GIL instead of
        // running any faster in parallel. One at a time is both more correct and, per each type
        // becoming available as soon as its own request finishes, no worse for perceived speed.
        const latticeTypes = ['Quadrilateral Lattice', 'Hexagon Lattice', 'Triangle Lattice', 'Cairo-Pentagon Lattice', 'Octagon Square Lattice'];
        (async () => {
            for (const name of latticeTypes) {
                try {
                    const res = await fetch('/api/load-interface/lattice-elements/generate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ name, args: {} })
                    });
                    const data = await res.json();
                    if (data && data.polygons && data.centered_index !== undefined) {
                        setPreGeneratedLattices(prev => ({ ...prev, [name]: { polygons: data.polygons, centered_index: data.centered_index } }));
                    }
                } catch (e) {
                    console.error(`Failed to fetch ${name}:`, e);
                    setApiError(`Failed to pre-load ${name}: ${e}`);
                }
            }
        })();

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [setApiError]);
}

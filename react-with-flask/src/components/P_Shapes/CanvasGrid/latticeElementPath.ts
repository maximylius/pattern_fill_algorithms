/** Converts backend polygon coordinate lists (`[[exterior_coords], [hole_coords], ...]` per
 *  polygon) into SVG path `d` strings, one per polygon. Pure — no component state. Extracted
 *  verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically). */
export function polygonsToSvgPaths(polygons: number[][][][]): string[] {
    return polygons.map(rings => {
        // rings = [[exterior_coords], [hole_coords], ...]
        if (!rings || rings.length === 0) return '';
        const paths: string[] = [];

        // Exterior ring (first ring)
        const exteriorCoords = rings[0];
        if (exteriorCoords && exteriorCoords.length > 0) {
            const points = exteriorCoords.map(([x, y]) => `${x},${y}`).join(' ');
            paths.push(`M ${points} Z`);
        }

        // Holes (remaining rings)
        for (let i = 1; i < rings.length; i++) {
            const holeCoords = rings[i];
            if (holeCoords && holeCoords.length > 0) {
                const points = holeCoords.map(([x, y]) => `${x},${y}`).join(' ');
                paths.push(`M ${points} Z`);
            }
        }
        return paths.join(' ');
    });
}

/** Builds the SVG path `d` string for the lattice-element preview overlay (`svg_grid.tsx`'s
 *  "background lattice"): either real fetched polygon data (`params.polygons`), or a legacy
 *  simple-grid fallback pattern per lattice type when no polygons are available yet. Pure — no
 *  component state. */
export function generateLatticeElementPath(
    type: string,
    bounds: { minX: number; maxX: number; minY: number; maxY: number },
    params: Record<string, unknown> = {},
): string {
    // If we have fetched polygon data, convert it to path format
    if (params.polygons && Array.isArray(params.polygons) && params.polygons.length > 0) {
        const paths = polygonsToSvgPaths(params.polygons as number[][][][]);
        return paths.join(' ');
    }

    // Fallback: generate simple grid pattern (legacy)
    const { minX, maxX, minY, maxY } = bounds;
    const w = maxX - minX;
    const h = maxY - minY;
    const cellSize = (params.cellSize as number | undefined) || Math.min(w, h) / 5;
    const paths: string[] = [];

    if (type === 'Square') {
        for (let x = minX; x <= maxX; x += cellSize) {
            paths.push(`M ${x} ${minY} L ${x} ${maxY}`);
        }
        for (let y = minY; y <= maxY; y += cellSize) {
            paths.push(`M ${minX} ${y} L ${maxX} ${y}`);
        }
    } else if (type === 'Hexagon') {
        const hexSize = cellSize / 1.5;
        const yOffset = (hexSize * Math.sqrt(3)) / 2;
        for (let y = minY; y <= maxY; y += yOffset) {
            for (let x = minX; x <= maxX; x += hexSize * 1.5) {
                const offsetX = (Math.floor((y - minY) / yOffset) % 2) * (hexSize * 0.75);
                const cx = x + offsetX;
                const cy = y;
                const hex = [];
                for (let i = 0; i < 6; i++) {
                    const angle = (i * Math.PI) / 3;
                    const px = cx + hexSize * Math.cos(angle);
                    const py = cy + hexSize * Math.sin(angle);
                    hex.push(`${px},${py}`);
                }
                paths.push(`M ${hex.join(' L ')} Z`);
            }
        }
    } else if (type === 'Triangle') {
        const triSize = cellSize;
        for (let y = minY; y <= maxY; y += (triSize * Math.sqrt(3)) / 2) {
            for (let x = minX; x <= maxX; x += triSize) {
                const isEven = Math.floor((y - minY) / ((triSize * Math.sqrt(3)) / 2)) % 2 === 0;
                const offsetX = isEven ? 0 : triSize / 2;
                const cx = x + offsetX;
                paths.push(`M ${cx - triSize / 2},${y + (triSize * Math.sqrt(3)) / 3} L ${cx + triSize / 2},${y + (triSize * Math.sqrt(3)) / 3} L ${cx},${y - (2 * triSize * Math.sqrt(3)) / 3} Z`);
            }
        }
    } else if (type === 'Cairo Pentagon' || type === 'Octa-Square: Octagon' || type === 'Octa-Square: Square') {
        // Simple grid representation
        for (let x = minX; x <= maxX; x += cellSize) {
            paths.push(`M ${x} ${minY} L ${x} ${maxY}`);
        }
        for (let y = minY; y <= maxY; y += cellSize) {
            paths.push(`M ${minX} ${y} L ${maxX} ${y}`);
        }
    }

    return paths.join(' ');
}

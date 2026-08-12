import type { ShapeObjItem, ShapesDict, ShapeId, Point, ShapeRings } from '../../../types';
import { backendPolygonsToRings } from '../../../svg_shape';

/**
 * Service for lattice element operations
 */
export class LatticeService {
    /**
     * Insert lattice elements as dump shapes (ungrouped)
     */
    static async insertLatticeAsDumpShapes(
        latticeName: string,
        polygons: number[][][][],
        drawInstance: any,
        onCreate: (shapes: ShapeObjItem[]) => void
    ): Promise<void> {
        if (!drawInstance || !polygons.length) return;

        const shapeObjArr: ShapeObjItem[] = polygons.map((poly, idx) => {
            const rings = backendPolygonsToRings([poly]);
            const points = rings[0].exterior;

            const svgPoly = drawInstance.polygon(points);
            svgPoly.node.classList.add('dumb-shape');
            svgPoly.node.classList.add('lattice-element');

            return {
                shapeInstance: svgPoly,
                shapeClass: 'dumb-shape',
                id: `${latticeName}_${idx}`,
                labelBase: `${latticeName} ${idx}`,
            };
        });

        onCreate(shapeObjArr);
    }

    /**
     * Insert lattice elements as a grouped shape
     */
    static async insertLatticeAsGroupedShapes(
        latticeName: string,
        polygons: number[][][][],
        drawInstance: any,
        onCreate: (shapes: ShapeObjItem[]) => void
    ): Promise<void> {
        if (!drawInstance || !polygons.length) return;

        // Combine all rings into a single grouped shape
        const allRings: ShapeRings[] = [];
        for (const poly of polygons) {
            const rings = backendPolygonsToRings([poly]);
            allRings.push(...rings);
        }

        // Create a single shape with multiple rings
        const points = allRings[0].exterior;
        const svgPoly = drawInstance.polygon(points);
        svgPoly.node.classList.add('dumb-shape');
        svgPoly.node.classList.add('lattice-element');

        // Store additional rings in the shape instance if needed
        (svgPoly as any).rings = allRings;

        const shapeObjArr: ShapeObjItem[] = [
            {
                shapeInstance: svgPoly,
                shapeClass: 'dumb-shape',
                id: latticeName,
                labelBase: latticeName,
            },
        ];

        onCreate(shapeObjArr);
    }

    /**
     * Fetch pre-generated lattice from backend
     */
    static async fetchLatticeGeometry(
        latticeName: string,
        args: Record<string, any> = {}
    ): Promise<{ polygons: number[][][][]; centered_index: number } | null> {
        try {
            const response = await fetch('/api/load-interface/lattice-elements/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: latticeName, args }),
            });

            if (!response.ok) {
                console.error(`Failed to fetch lattice ${latticeName}`);
                return null;
            }

            const data = await response.json();
            if (data.polygons && data.centered_index !== undefined) {
                return {
                    polygons: data.polygons,
                    centered_index: data.centered_index,
                };
            }
            return null;
        } catch (error) {
            console.error(`Error fetching lattice ${latticeName}:`, error);
            return null;
        }
    }

    /**
     * Fetch all default lattice geometries
     */
    static async fetchAllLatticeGeometries(): Promise<
        Record<string, { polygons: number[][][][]; centered_index: number }>
    > {
        const latticeTypes = [
            'Quadrilateral Lattice',
            'Hexagon Lattice',
            'Triangle Lattice',
            'Kairo-Pentagon Lattice',
            'Octagon Square Lattice',
        ];

        const results = await Promise.all(
            latticeTypes.map(async name => {
                const data = await this.fetchLatticeGeometry(name);
                return { name, data };
            })
        );

        const generated: Record<string, { polygons: number[][][][]; centered_index: number }> =
            {};
        results.forEach(({ name, data }) => {
            if (data) {
                generated[name] = data;
            }
        });

        return generated;
    }
}

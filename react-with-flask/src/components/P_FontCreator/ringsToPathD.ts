import type { ShapeRings } from '../../types';

/** Shared ShapeRings -> SVG path 'd' converter -- previously duplicated locally in FontGrid.tsx;
 *  extracted so P_Shapes.tsx's text-tool font-layer integration can reuse the exact same
 *  conversion instead of a second copy. */
export function ringsToPathD(rings: ShapeRings): string {
  return rings.map(({ exterior, holes }) =>
    [exterior, ...holes].map(ring =>
      'M' + ring.map(([x, y]) => `${x},${y}`).join('L') + 'Z'
    ).join(' ')
  ).join(' ');
}

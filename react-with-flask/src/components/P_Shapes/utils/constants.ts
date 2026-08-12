/** Map toolbar lattice types to API lattice names */
export const LATTICE_TYPE_TO_API_NAME: Record<string, string> = {
    'Square': 'Quadrilateral Lattice',
    'Hexagon': 'Hexagon Lattice',
    'Triangle': 'Triangle Lattice',
    'Kairo Pentagon': 'Kairo-Pentagon Lattice',
    'Octa-Square: Octagon': 'Octagon Square Lattice',
    'Octa-Square: Square': 'Octagon Square Lattice',
};

export const get_discrete_zoom_class = (zoom: number) => {
    if (zoom > 7) return 'zoom-1000';
    if (zoom > 5) return 'zoom-500';
    if (zoom > 3) return 'zoom-300';
    if (zoom > 2) return 'zoom-200';
    if (zoom > 1) return 'zoom-100';
    if (zoom > 0.5) return 'zoom-050';
    return 'zoom-025';
};

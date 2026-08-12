/**
 * Generates the label for a newly created shape: always "{base} {n}" starting
 * at 1 (never a bare "{base}"), space-separated (no underscores). Used by every
 * shape-creation entry point (freehand/dumb-shape drawing, smart shapes, chain
 * modules, patterns, text, paste/duplicate) so naming stays consistent no
 * matter which tool created the shape.
 */
export function nextShapeLabel(base: string, existingLabels: string[]): string {
    const prefix = base + ' ';
    const used = new Set(
        existingLabels
            .filter(l => l.startsWith(prefix))
            .map(l => parseInt(l.slice(prefix.length), 10))
            .filter(n => Number.isInteger(n) && n > 0)
    );
    let i = 1;
    while (used.has(i)) i++;
    return `${base} ${i}`;
}

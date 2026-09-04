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

/**
 * Generates the label for one piece of a Vector Path split, per the spec: splitting "Line 1"
 * produces "Line 1 Split 1" / "Line 1 Split 2"; splitting "Line 1 Split 2" again (i.e. the
 * shape being split already carries a "... Split N[-M[-...]]" suffix) extends that trailing
 * chain instead of starting a fresh "Split 1" -- "Line 1 Split 2-1" / "Line 1 Split 2-2" --
 * and splitting that again gives "Line 1 Split 2-2-1" / "Line 1 Split 2-2-2". `pieceIndex` is
 * 1-based (supports the general N-piece case, not just 2). Falls back to `nextShapeLabel`-style
 * de-duplication (appending a trailing " 2", " 3", ...) only in the unlikely event the computed
 * label already collides with an existing one.
 */
export function nextSplitLabel(origLabel: string, pieceIndex: number, existingLabels: string[]): string {
    const m = origLabel.match(/^(.*) Split ((?:\d+-)*\d+)$/);
    const label = m ? `${m[1]} Split ${m[2]}-${pieceIndex}` : `${origLabel} Split ${pieceIndex}`;
    if (!existingLabels.includes(label)) return label;
    return nextShapeLabel(label, existingLabels);
}

/** ROADMAP: a text shape's default name should be derived from its own text content (first ~15
 *  characters), not a generic "Text 1" counter -- lets the Shapes list double as a way to find a
 *  text shape by searching for a word in it. Collapses newlines/runs of whitespace to a single
 *  space first (so a multi-line text's name doesn't contain a literal line break), falls back to
 *  `nextShapeLabel`-style " N" de-duplication only if the derived name collides with an existing
 *  one (two different texts both starting the same first 15 characters, or the same text used
 *  twice) -- same collision convention every other shape type already uses. */
export function nextTextShapeLabel(text: string, existingLabels: string[]): string {
    const base = text.trim().replace(/\s+/g, ' ').slice(0, 15) || 'Text';
    if (!existingLabels.includes(base)) return base;
    return nextShapeLabel(base, existingLabels);
}

/** Human-readable base label for auto-naming new shapes, keyed by the drawing-tool/shapeClass
 *  string that created them. Moved here (from `P_Shapes.tsx`) so extracted handlers under
 *  `components/P_Shapes/` can import it without a circular import back to `P_Shapes.tsx` itself. */
export function toDefaultLabel(toolType: string): string {
    switch (toolType) {
        case 'freehand':            return 'Freehand';
        case 'click-poly':          return 'Click';
        case 'draw-brush':          return 'Brush';
        case 'click-brush':         return 'Brush';
        case 'vector-path':         return 'Vector Path';
        case 'draw-vector-path':    return 'Vector Path';
        case 'rectangle':           return 'Rectangle';
        case 'square':              return 'Square';
        case 'circle':              return 'Circle';
        case 'ellipse':             return 'Ellipse';
        case 'freehand-selection':
        case 'rectangle-selection':
        case 'click-only-selection': return 'Selection';
        case 'dumb-shape':          return 'Shape';
        case 'smart-shape':         return 'Shape';
        case 'module-shape':        return 'Module';
        default:                    return toolType.replace(/-/g, ' ');
    }
}

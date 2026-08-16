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

// ---------------------------------------------------------------------------
// SVG path 'd' → rings — used by P_Shapes insertTextShape() and TextToolPanel.
// Split into its own file (not exported from TextToolPanel.tsx) so that file
// only exports the component, keeping Fast Refresh working for it.
// ---------------------------------------------------------------------------

type Point = [number, number];
type Ring = Point[];

export function svgPathDToRings(d: string): { exterior: Point[]; holes: Point[][] }[] {
    const rings: Ring[] = [];
    let current: Ring = [];
    let cx = 0, cy = 0;
    const tokens = d.match(/[MLHVCQTSAZmlhvcqtsaz]|[-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/g) ?? [];
    let i = 0;
    let cmd = '';
    const num = () => parseFloat(tokens[i++]);
    while (i < tokens.length) {
        const t = tokens[i];
        if (/[MLHVCQTSAZmlhvcqtsaz]/.test(t)) { cmd = t; i++; }
        if (cmd === 'M') { if (current.length > 0) rings.push(current); current = []; cx = num(); cy = num(); current.push([cx, cy]); cmd = 'L'; }
        else if (cmd === 'm') { if (current.length > 0) rings.push(current); current = []; cx += num(); cy += num(); current.push([cx, cy]); cmd = 'l'; }
        else if (cmd === 'L') { cx = num(); cy = num(); current.push([cx, cy]); }
        else if (cmd === 'l') { cx += num(); cy += num(); current.push([cx, cy]); }
        else if (cmd === 'H') { cx = num(); current.push([cx, cy]); }
        else if (cmd === 'h') { cx += num(); current.push([cx, cy]); }
        else if (cmd === 'V') { cy = num(); current.push([cx, cy]); }
        else if (cmd === 'v') { cy += num(); current.push([cx, cy]); }
        else if (cmd === 'C') { num(); num(); num(); num(); cx = num(); cy = num(); current.push([cx, cy]); }
        else if (cmd === 'c') { num(); num(); num(); num(); cx += num(); cy += num(); current.push([cx, cy]); }
        else if (cmd === 'Q' || cmd === 'T') { num(); num(); cx = num(); cy = num(); current.push([cx, cy]); }
        else if (cmd === 'q' || cmd === 't') { num(); num(); cx += num(); cy += num(); current.push([cx, cy]); }
        else if (cmd === 'Z' || cmd === 'z') { if (current.length > 0) rings.push(current); current = []; }
        else { i++; }
    }
    if (current.length > 0) rings.push(current);
    return rings.filter(r => r.length >= 3).map(r => ({ exterior: r, holes: [] }));
}

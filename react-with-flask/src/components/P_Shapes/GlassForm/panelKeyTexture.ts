/** The facet texture of a lit panel key, as one square SVG tile that repeats without a seam: every line has a rational
 *  slope and is drawn at every neighbouring offset of the tile, so it continues across the tile's own edges. Built once
 *  and handed to the CSS (`panel-keys.css`) as `--panel-key-facets`. */
const ACCENT = [150, 210, 250];
const TILE_PX = 40;

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function buildTile(alphaScale = 1): string {
    const S = TILE_PX;
    const dark = mix(ACCENT, [20, 30, 90], 0.6);
    // [dx, dy, alpha, width, offset]: direction of the line family, its strength and thickness, and where it sits
    const families: [number, number, number, number, number][] = [[1, 1, 0.55, 1.1, 0], [1, -1, 0.4, 0.9, 17], [2, 1, 0.45, 1.3, 9], [1, -2, 0.35, 0.8, 26], [3, 1, 0.3, 1, 31]];
    const lines: string[] = [];
    families.forEach(([dx, dy, alpha, width, offset], k) => {
        for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
            const cx = offset + i * S, cy = (k * 7 + j * S) % (S * 4), len = S * 3;
            const color = k % 2 ? `rgba(${dark.join(',')},${+(alpha * 0.4 * alphaScale).toFixed(3)})` : `rgba(255,255,255,${+(alpha * alphaScale).toFixed(3)})`;
            lines.push(`<line x1='${cx - dx * len}' y1='${cy - dy * len}' x2='${cx + dx * len}' y2='${cy + dy * len}' stroke='${color}' stroke-width='${width}'/>`);
        }
    });
    return `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='${S}' height='${S}' viewBox='0 0 ${S} ${S}'>${lines.join('')}</svg>")`;
}

let installed = false;
export function installPanelKeyTexture(): void {
    if (installed || typeof document === 'undefined') return;
    installed = true;
    const root = document.documentElement.style;
    root.setProperty('--panel-key-facets', buildTile());
    // For buttons that are not `PanelButton`s (glass, ui and bootstrap buttons inside panels): the texture strength is
    // baked into the images, so it can be one more background layer on the button itself.
    root.setProperty('--panel-key-facets-faint', buildTile(0.06));
    root.setProperty('--panel-key-grain-faint', `url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='30' height='30'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='2.55' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .05 0'/></filter><rect width='100%25' height='100%25' filter='url(%23n)'/></svg>")`);
}

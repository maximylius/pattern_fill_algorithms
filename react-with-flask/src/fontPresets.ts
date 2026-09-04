/** Open-source (Google Fonts, OFL/Apache-licensed) font presets, served via jsDelivr's
 *  @fontsource CDN — opentype.js already parses WOFF natively, so these are fetched directly, no
 *  build-time bundling needed. Shared between the Text tool (TextToolPanel.tsx) and Font Creator's
 *  base-font picker, both of which need "pick an online font by name" — extracted here (top-level,
 *  not a category folder) per this repo's own convention for logic used across more than one
 *  category. Originally just 4 entries inline in TextToolPanel.tsx; extended to a broader curated
 *  set covering sans/serif/display/handwriting/monospace, still just a starting list -- anyone can
 *  always fall back to a custom URL (Text tool) or a local file upload (Font Creator) for anything
 *  not here. */

export type FontPresetCategory = 'Custom' | 'Sans Serif' | 'Serif' | 'Display' | 'Handwriting' | 'Monospace';

/** A real CSS generic font family a browser can always fall back to -- deliberately excludes
 *  'Custom' itself (a custom font's ancestor must be a REAL rendering fallback, not another
 *  category with no CSS generic of its own). 'Display' has no true CSS generic either, but is
 *  kept here since a built-in preset's own `category` already doubles as its ancestor (mapped to
 *  `sans-serif` at the point of use) -- only a CUSTOM font needs this explicit, adjustable field. */
export type FontAncestor = Exclude<FontPresetCategory, 'Custom'>;

export type FontPreset = {
  label: string;
  url: string;
  category: FontPresetCategory;
  /** Only meaningful when `category === 'Custom'` -- which real CSS generic family (serif,
   *  sans-serif, monospace, cursive, ...) this custom font should render as before/if it loads,
   *  and fall back to entirely if it fails to load. User-adjustable (ROADMAP: "custom fonts must
   *  inherit some type of ancestor font that is not a custom font itself... and that should stay
   *  adjustable") -- defaults to 'Sans Serif' (the safest generic guess) until the user picks a
   *  better match. */
  ancestor?: FontAncestor;
};

function fontsource(pkg: string, weight: number = 400, style: 'normal' | 'italic' = 'normal'): string {
  return `https://cdn.jsdelivr.net/npm/@fontsource/${pkg}/files/${pkg}-latin-${weight}-${style}.woff`;
}

export const FONT_PRESETS: FontPreset[] = [
  // Sans Serif
  { label: 'Roboto',           url: fontsource('roboto'),           category: 'Sans Serif' },
  { label: 'Open Sans',        url: fontsource('open-sans'),        category: 'Sans Serif' },
  { label: 'Lato',             url: fontsource('lato'),             category: 'Sans Serif' },
  { label: 'Montserrat',       url: fontsource('montserrat'),       category: 'Sans Serif' },
  { label: 'Poppins',          url: fontsource('poppins'),          category: 'Sans Serif' },
  { label: 'Inter',            url: fontsource('inter'),            category: 'Sans Serif' },
  { label: 'Nunito',           url: fontsource('nunito'),           category: 'Sans Serif' },
  { label: 'Raleway',          url: fontsource('raleway'),          category: 'Sans Serif' },
  { label: 'Ubuntu',           url: fontsource('ubuntu'),           category: 'Sans Serif' },
  { label: 'Work Sans',        url: fontsource('work-sans'),        category: 'Sans Serif' },
  { label: 'Rubik',            url: fontsource('rubik'),            category: 'Sans Serif' },
  { label: 'Mulish',           url: fontsource('mulish'),           category: 'Sans Serif' },
  { label: 'Karla',            url: fontsource('karla'),            category: 'Sans Serif' },
  { label: 'DM Sans',          url: fontsource('dm-sans'),          category: 'Sans Serif' },
  { label: 'Quicksand',        url: fontsource('quicksand'),        category: 'Sans Serif' },
  { label: 'Josefin Sans',     url: fontsource('josefin-sans'),     category: 'Sans Serif' },
  { label: 'Noto Sans',        url: fontsource('noto-sans'),        category: 'Sans Serif' },
  { label: 'Source Sans 3',    url: fontsource('source-sans-3'),    category: 'Sans Serif' },
  { label: 'IBM Plex Sans',    url: fontsource('ibm-plex-sans'),    category: 'Sans Serif' },

  // Serif
  { label: 'Playfair Display', url: fontsource('playfair-display'), category: 'Serif' },
  { label: 'Merriweather',     url: fontsource('merriweather'),     category: 'Serif' },
  { label: 'PT Serif',         url: fontsource('pt-serif'),         category: 'Serif' },
  { label: 'Lora',             url: fontsource('lora'),             category: 'Serif' },
  { label: 'Crimson Text',     url: fontsource('crimson-text'),     category: 'Serif' },
  { label: 'Roboto Slab',      url: fontsource('roboto-slab'),      category: 'Serif' },
  { label: 'IBM Plex Serif',   url: fontsource('ibm-plex-serif'),   category: 'Serif' },
  { label: 'Noto Serif',       url: fontsource('noto-serif'),       category: 'Serif' },

  // Display
  { label: 'Oswald',           url: fontsource('oswald'),           category: 'Display' },
  { label: 'Bebas Neue',       url: fontsource('bebas-neue'),       category: 'Display' },
  { label: 'Abril Fatface',    url: fontsource('abril-fatface'),    category: 'Display' },
  { label: 'Anton',            url: fontsource('anton'),            category: 'Display' },
  { label: 'Righteous',        url: fontsource('righteous'),        category: 'Display' },

  // Handwriting
  { label: 'Dancing Script',   url: fontsource('dancing-script'),   category: 'Handwriting' },
  { label: 'Pacifico',         url: fontsource('pacifico'),         category: 'Handwriting' },
  { label: 'Caveat',           url: fontsource('caveat'),           category: 'Handwriting' },
  { label: 'Indie Flower',     url: fontsource('indie-flower'),     category: 'Handwriting' },
  { label: 'Permanent Marker', url: fontsource('permanent-marker'), category: 'Handwriting' },
  { label: 'Shadows Into Light', url: fontsource('shadows-into-light'), category: 'Handwriting' },

  // Monospace
  { label: 'JetBrains Mono',   url: fontsource('jetbrains-mono'),   category: 'Monospace' },
  { label: 'Fira Code',        url: fontsource('fira-code'),        category: 'Monospace' },
  { label: 'Space Mono',       url: fontsource('space-mono'),       category: 'Monospace' },
  { label: 'IBM Plex Mono',    url: fontsource('ibm-plex-mono'),    category: 'Monospace' },
  { label: 'Courier Prime',    url: fontsource('courier-prime'),    category: 'Monospace' },
];

// 'Custom' deliberately sorts FIRST (ROADMAP: "the very top section of the drop down (above sans
// serif) shall be 'Custom'") -- a user's own saved fonts are the most likely thing they want to
// pick again, ahead of the curated online catalog.
export const FONT_PRESET_CATEGORIES: FontPresetCategory[] = ['Custom', 'Sans Serif', 'Serif', 'Display', 'Handwriting', 'Monospace'];

// ---------------------------------------------------------------------------
// Custom fonts -- ROADMAP: a user-saved (name, URL) list, persisted per-browser (not per-project;
// a font URL is equally useful across every project, same reasoning as the app's other localStorage-
// backed small settings, e.g. LatticeElementForm.tsx's lsGetLEF()). Surfaced as the 'Custom'
// category in both the Text tool's font dropdown and Font Creator's own base-font picker, since
// both already iterate FONT_PRESET_CATEGORIES/a merged preset list identically.
// ---------------------------------------------------------------------------

const CUSTOM_FONTS_KEY = 'customFonts';

export const FONT_ANCESTORS: FontAncestor[] = ['Sans Serif', 'Serif', 'Display', 'Handwriting', 'Monospace'];
const VALID_ANCESTORS = FONT_ANCESTORS;

export function getCustomFontPresets(): FontPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_FONTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((f): f is { label: string; url: string; ancestor?: string } => typeof f?.label === 'string' && typeof f?.url === 'string')
      .map(f => ({
        label: f.label, url: f.url, category: 'Custom' as const,
        ancestor: (VALID_ANCESTORS as string[]).includes(f.ancestor ?? '') ? (f.ancestor as FontAncestor) : 'Sans Serif',
      }));
  } catch {
    return [];
  }
}

function persistCustomFonts(fonts: FontPreset[]): void {
  try {
    localStorage.setItem(CUSTOM_FONTS_KEY, JSON.stringify(fonts.map(({ label, url, ancestor }) => ({ label, url, ancestor }))));
  } catch { /* best-effort -- a full/blocked localStorage just means the font isn't remembered */ }
}

/** Adds (or, if the same URL is already saved, renames/re-ancestors) a custom font. `ancestor`
 *  defaults to 'Sans Serif' when omitted (e.g. adding via the plain "save this URL" flow) --
 *  adjustable afterward via `setCustomFontAncestor`. Returns the updated list. */
export function addCustomFontPreset(label: string, url: string, ancestor: FontAncestor = 'Sans Serif'): FontPreset[] {
  const existing = getCustomFontPresets().filter(f => f.url !== url);
  const updated = [...existing, { label: label || url, url, category: 'Custom' as const, ancestor }];
  persistCustomFonts(updated);
  return updated;
}

/** Changes just the ancestor (real CSS generic fallback family) of an already-saved custom font --
 *  the "stay adjustable" half of the ROADMAP ask, so picking the wrong generic once doesn't mean
 *  re-adding the whole font to fix it. No-op if `url` isn't a saved custom font. */
export function setCustomFontAncestor(url: string, ancestor: FontAncestor): FontPreset[] {
  const updated = getCustomFontPresets().map(f => f.url === url ? { ...f, ancestor } : f);
  persistCustomFonts(updated);
  return updated;
}

export function removeCustomFontPreset(url: string): FontPreset[] {
  const updated = getCustomFontPresets().filter(f => f.url !== url);
  persistCustomFonts(updated);
  return updated;
}

/** All presets a font dropdown should offer -- the user's saved custom fonts first, then the
 *  curated online catalog. Callers filter this by FONT_PRESET_CATEGORIES the same way they
 *  already filter FONT_PRESETS alone. */
export function getAllFontPresets(): FontPreset[] {
  return [...getCustomFontPresets(), ...FONT_PRESETS];
}

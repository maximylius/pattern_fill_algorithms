import { useState, useEffect, useRef, useCallback } from 'react';
import { Button, Form, ButtonGroup } from 'react-bootstrap';
import type { TextShapeParams } from '../../../types';
import { FONT_PRESETS, FONT_PRESET_CATEGORIES, FONT_ANCESTORS, getCustomFontPresets, addCustomFontPreset, removeCustomFontPreset, setCustomFontAncestor, type FontPresetCategory, type FontAncestor } from '../../../fontPresets';
import { JoystickSlider } from '../utils/JoystickSlider';

// ---------------------------------------------------------------------------
// opentype.js — lazy-loaded so the heavy wasm bundle only loads on first use
// ---------------------------------------------------------------------------
import type { Font, Path } from 'opentype.js';
type OTFont = Font;

// ROADMAP: "the text input field shall be styled correctly (custom fonts shall be displayed as
// their ancestor font if possible)" -- the textarea below previously had no fontFamily at all,
// always showing the browser's default UI font no matter which font was actually picked. Two-part
// fix: (1) the exact CSS "ancestor"/generic family a font PRESET's own category maps to, used as
// the immediate fallback (and the only option for a raw custom URL with no known category) -- CSS
// applies this automatically while the real font is still loading, and (2) actually registering
// the real font file as a browser-usable CSS font (see registerPreviewFontFace below) for a
// pixel-exact preview once it's ready, going beyond "ancestor" to the real thing when possible.
const CATEGORY_GENERIC_FAMILY: Record<FontPresetCategory, string> = {
    'Sans Serif': 'sans-serif',
    'Serif': 'serif',
    'Display': 'sans-serif', // CSS has no true "display" generic; most display faces are sans-based
    'Handwriting': 'cursive',
    'Monospace': 'monospace',
    'Custom': 'sans-serif', // no category info for a user's own saved/typed URL -- safest default
};

// One stable CSS family name reused for whichever font is currently loaded for preview -- avoids
// minting a unique name (and leaking `document.fonts` entries) per font change; the previously
// registered FontFace is explicitly deleted before adding the new one (see the effect below).
const PREVIEW_FONT_FAMILY = 'PFTextToolPreview';

async function loadFont(url: string): Promise<OTFont> {
    const opentype = await import('opentype.js');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching font from ${url}`);
    const buffer = await res.arrayBuffer();
    return opentype.parse(buffer);
}

/** Shear all points of an opentype Path's commands in place (SVG y-down coords: glyph ascenders
 *  sit at negative y relative to the baseline, so `x -= y * shear` leans the top of each glyph
 *  to the right for a positive shear -- the standard italic-oblique direction). */
function shearPathCommands(path: Path, shear: number) {
    for (const c of path.commands) {
        if ('x' in c && c.x != null && c.y != null) c.x -= c.y * shear;
        if ('x1' in c && c.x1 != null && c.y1 != null) c.x1 -= c.y1 * shear;
        if ('x2' in c && c.x2 != null && c.y2 != null) c.x2 -= c.y2 * shear;
    }
}

const ITALIC_SHEAR = 0.22;
const BOLD_STAMP_OFFSETS: [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];

export type CharStyle = {
    bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean;
    /** Per-character font-size OVERRIDE, in the same units as TextShapeParams.fontSize -- absent
     *  means "use the text's own base fontSize" (today's only behavior). Feasible cheaply because
     *  glyphs are already shaped one character at a time with explicit pen-position tracking (see
     *  textToPathD's own doc) -- a size override just changes what size THIS ONE call to
     *  font.getPath/getAdvanceWidth uses; baseline alignment needs no special handling since
     *  opentype.js already draws every glyph relative to the same baseline Y regardless of size.
     *  Line HEIGHT does need it, though -- see textToPathD's per-line max-size computation. */
    fontSize?: number;
};

interface TextStyleOpts {
    /** Index-aligned with the FULL `text` string (including newlines) -- ROADMAP: styles apply
     *  per letter, not to the whole text block. */
    charStyles?: CharStyle[];
    lineHeightMult?: number;
    /** ROADMAP: "linksbündig/centered/rechtsbündig/Blocksatz" (left/center/right/justify) --
     *  see TextShapeParams.textAlign's own doc for the "measured against the widest line" and
     *  "last line stays unstretched" conventions. Default 'left' (identical to the previous,
     *  unstyled behavior -- no reference width computed at all when left-aligned). */
    textAlign?: 'left' | 'center' | 'right' | 'justify';
}

/** Renders `text` character-by-character (own pen-position tracking, since per-glyph style needs
 *  each glyph shaped independently rather than one `font.getPath(fullLine, ...)` call) so bold/
 *  italic/underline/strikethrough can vary per letter. Kerning between glyphs is NOT applied this
 *  way (opentype.js's kerning only happens inside one multi-character `getPath` call) -- an
 *  accepted trade-off for per-letter styling support, flagged rather than silently dropped. */
function textToPathD(font: OTFont, text: string, fontSize: number, letterSpacing: number, opts: TextStyleOpts = {}): string {
    if (!text) return '';
    const { charStyles, lineHeightMult = 1.2, textAlign = 'left' } = opts;
    const lines = text.split('\n');
    const extraSpacing = (letterSpacing / 1000) * fontSize;
    const thickness = Math.max(1, fontSize * 0.05);
    const dParts: string[] = [];
    let globalIdx = 0;

    // Per-CHARACTER font size (ROADMAP: "different font sizes within the same text input") --
    // absent means "use the text's own base fontSize". Feasible cheaply since glyphs are already
    // shaped one character at a time with explicit pen-position tracking (this function's own
    // doc) -- baseline alignment needs no special handling (opentype.js draws every glyph relative
    // to the same baseline Y regardless of size), but LINE HEIGHT does: a line containing one
    // larger character needs proportionally more room below it, so each line's own height is
    // driven by the LARGEST size actually used on it (falling back to the base fontSize for an
    // empty line), not a fixed per-line constant. Known, deliberate simplification: underline/
    // strikethrough bar thickness/vertical offset still use the base `fontSize` uniformly (not
    // per-character) -- correct for the common case (uniform size under one underlined run) and
    // out of scope for what was actually asked (font size, not the size/underline interaction).
    const sizeAt = (idx: number) => charStyles?.[idx]?.fontSize ?? fontSize;

    // Alignment + line-height pre-pass: each line's natural width (ignoring alignment/justify --
    // this IS the un-stretched width every option measures against), space-character count
    // (justify only, to know how much extra width to distribute per space), and max character size
    // (line-height only). Cheap re-walk of the same getAdvanceWidth calls the real pass below
    // makes -- no glyph paths generated here, so this stays fast even for longer text.
    let idxCursor = 0;
    const lineWidths: number[] = [];
    const lineMaxSize: number[] = [];
    for (const line of lines) {
        let w = 0, maxSize = fontSize;
        for (const ch of line) {
            const chSize = sizeAt(idxCursor);
            w += font.getAdvanceWidth(ch, chSize) + extraSpacing;
            if (chSize > maxSize) maxSize = chSize;
            idxCursor++;
        }
        lineWidths.push(w);
        lineMaxSize.push(maxSize);
        idxCursor++; // the '\n' String.split consumed between lines
    }
    const maxLineWidth = Math.max(0, ...lineWidths);
    const spaceCounts = textAlign === 'justify' ? lines.map(line => (line.match(/ /g) ?? []).length) : [];
    // Cumulative baseline Y per line -- the gap ABOVE line `i` is driven by line `i-1`'s own
    // (possibly larger-than-base) max size, so a big character doesn't visually collide with the
    // line below it.
    const baselineYs: number[] = [0];
    for (let i = 1; i < lines.length; i++) baselineYs.push(baselineYs[i - 1] + lineMaxSize[i - 1] * lineHeightMult);

    lines.forEach((line, li) => {
        const baselineY = baselineYs[li];
        const isLastLine = li === lines.length - 1;
        // 'justify' stretches inter-word gaps to reach maxLineWidth on every line except the last
        // (standard convention -- a short trailing line stretched to full width reads as a
        // mistake) and only when the line actually HAS a space to distribute the extra width into
        // (a single "word" line has nothing to stretch, so it falls back to left-aligned).
        const justifyExtraPerSpace = textAlign === 'justify' && !isLastLine && spaceCounts[li] > 0
            ? (maxLineWidth - lineWidths[li]) / spaceCounts[li] : 0;
        let penX = textAlign === 'center' ? (maxLineWidth - lineWidths[li]) / 2
            : textAlign === 'right' ? (maxLineWidth - lineWidths[li])
            : 0;
        // Contiguous underline/strikethrough runs within this line, drawn as one bar each
        // (FONT_CREATOR.md's "single shape per run", not per glyph).
        let underlineRunStart: number | null = null;
        let strikeRunStart: number | null = null;
        const closeRunAt = (startRef: number | null, y: number, endX: number) => {
            if (startRef === null) return;
            dParts.push(`M ${startRef} ${y} L ${endX} ${y} L ${endX} ${y + thickness} L ${startRef} ${y + thickness} Z`);
        };

        for (const ch of line) {
            const style = charStyles?.[globalIdx] ?? {};
            const chSize = sizeAt(globalIdx);
            const boldOffset = chSize * 0.012;
            const startX = penX;
            if (ch.trim()) {
                const stamps = style.bold ? BOLD_STAMP_OFFSETS : [[0, 0] as [number, number]];
                for (const [dx, dy] of stamps) {
                    const path = font.getPath(ch, penX + dx * boldOffset, baselineY + dy * boldOffset, chSize);
                    if (style.italic) shearPathCommands(path, ITALIC_SHEAR);
                    const svg = path.toSVG(2);
                    const m = svg.match(/\sd="([^"]+)"/);
                    if (m) dParts.push(m[1]);
                }
            }
            penX += font.getAdvanceWidth(ch, chSize) + extraSpacing;
            if (ch === ' ') penX += justifyExtraPerSpace;

            // Underline/strikethrough run tracking -- a run breaks when the style turns off OR
            // when italic changes (the bar's own slant follows `italic`, see `shearAt` below).
            // Uses `startX` (this character's position BEFORE its own advance) to close a run,
            // not `penX` (already advanced past this character) -- otherwise a run that ends
            // right before a non-underlined character wrongly extends across that character too.
            if (style.underline) { if (underlineRunStart === null) underlineRunStart = startX; }
            else { closeRunAt(underlineRunStart, baselineY + fontSize * 0.12, startX); underlineRunStart = null; }
            if (style.strikethrough) { if (strikeRunStart === null) strikeRunStart = startX; }
            else { closeRunAt(strikeRunStart, baselineY - fontSize * 0.3, startX); strikeRunStart = null; }

            globalIdx++;
        }
        closeRunAt(underlineRunStart, baselineY + fontSize * 0.12, penX);
        closeRunAt(strikeRunStart, baselineY - fontSize * 0.3, penX);
        // Account for the '\n' String.split consumed between lines (not after the last one) so
        // `globalIdx` stays aligned with indices into the full `text` string.
        if (li < lines.length - 1) globalIdx++;
    });
    return dParts.join(' ');
}

// ---------------------------------------------------------------------------
// Font presets moved to src/fontPresets.ts (shared with Font Creator's base-font picker) —
// jsDelivr/@fontsource WOFF (opentype.js supports WOFF natively).
// ---------------------------------------------------------------------------
// Panel component
// ---------------------------------------------------------------------------

const DEFAULT_PARAMS: TextShapeParams = {
    text: 'Hello',
    fontUrl: FONT_PRESETS[0].url,
    fontSize: 500,
    letterSpacing: 0,
};

/** Keep `charStyles` index-aligned with `text` after an edit. Exact position-preserving tracking
 *  (shifting styled ranges around an insertion/deletion in the MIDDLE of the text) is a full
 *  rich-text position model, out of scope here -- this covers the common cases (typing/trimming
 *  at the end) exactly, and safely no-ops (drops per-char styling for the new length) on a
 *  non-trivial mid-text edit rather than silently misapplying stale styles to the wrong letters. */
function resyncCharStyles(oldText: string, newText: string, oldStyles?: CharStyle[]): CharStyle[] | undefined {
    if (!oldStyles || oldStyles.length === 0) return oldStyles;
    if (newText.startsWith(oldText)) return [...oldStyles, ...Array(newText.length - oldText.length).fill({})];
    if (oldText.startsWith(newText)) return oldStyles.slice(0, newText.length);
    return undefined;
}

export type TextToolPanelProps = {
    onClose: () => void;
    /** Called with the path 'd' string whenever it changes (live preview in main SVG) */
    onPreviewUpdate: (pathD: string | null) => void;
    /** Called to insert/update the shape */
    onInsert: (params: TextShapeParams, pathD: string) => void;
    /** When set: panel is in edit mode for an existing text shape */
    initialParams?: TextShapeParams;
    /** ROADMAP item 5, first real slice: Font Creator layers this text can render through instead
     *  of an opentype.js browser font -- P_Shapes.tsx supplies these since only it has access to
     *  the project's layers. */
    fontLayerOptions?: { id: string; name: string }[];
    /** Resolves `text` (first line only, this first slice) through the given font layer's own
     *  drawn glyph variants -- returns an SVG path 'd' string, same shape this panel already
     *  produces from opentype.js, so the rest of the insert flow is unchanged. Null when nothing
     *  renderable resulted (e.g. no glyphs drawn yet). */
    resolveFontLayerPathD?: (fontLayerId: string, text: string, fontSize: number, charStyles?: CharStyle[]) => string | null;
};

export default function TextToolPanel({ onClose, onPreviewUpdate, onInsert, initialParams, fontLayerOptions, resolveFontLayerPathD }: TextToolPanelProps) {
    const [params, setParams] = useState<TextShapeParams>(initialParams ?? DEFAULT_PARAMS);
    const [customUrl, setCustomUrl] = useState('');
    const [useCustomUrl, setUseCustomUrl] = useState(false);
    const [font, setFont] = useState<OTFont | null>(null);
    const [fontLoading, setFontLoading] = useState(false);
    const [fontError, setFontError] = useState<string | null>(null);
    const [pathD, setPathD] = useState('');
    const fontCacheRef = useRef<Record<string, OTFont>>({});
    // ROADMAP: "Custom" category at the top of the font dropdown, above Sans Serif -- localStorage-
    // backed (fontPresets.ts), re-read into state so adding/removing a custom font re-renders the
    // dropdown (localStorage itself isn't reactive).
    const [customFonts, setCustomFonts] = useState<typeof FONT_PRESETS>(() => getCustomFontPresets());
    const currentUrlIsCustomSaved = customFonts.some(f => f.url === (useCustomUrl ? customUrl : params.fontUrl));
    // ROADMAP: "custom fonts must inherit some type of ancestor font that is not a custom font
    // itself... and that should stay adjustable" -- the real CSS generic fallback (serif/sans-
    // serif/monospace/...) for whichever font is CURRENTLY typed into the custom-URL field but not
    // yet saved. Once saved, the ancestor lives on the preset itself (fontPresets.ts) and is
    // adjustable there instead -- this only covers the "haven't clicked Save yet" gap.
    const [adHocAncestor, setAdHocAncestor] = useState<FontAncestor>('Sans Serif');
    // Last known textarea selection range (captured on select/click/keyup, since a toolbar
    // button's own onClick would otherwise steal focus and collapse the selection before we can
    // read it) -- style toggles below apply to this range, per letter, not the whole text.
    const selectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
    // Mirrors `selectionRef.current.start` into real state -- only for the per-selection font-size
    // input's displayed value below, which reads it during render (a ref can't be read during
    // render, and wouldn't re-render the display on selection change anyway).
    const [selectionStart, setSelectionStart] = useState(0);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const captureSelection = () => {
        const el = textareaRef.current;
        if (!el) return;
        const start = el.selectionStart ?? 0;
        selectionRef.current = { start, end: el.selectionEnd ?? 0 };
        setSelectionStart(start);
    };

    // Re-init when initialParams changes (switching between edit targets)
    useEffect(() => {
        setParams(initialParams ?? DEFAULT_PARAMS);
        setCustomUrl('');
        setUseCustomUrl(false);
    }, [initialParams]);

    // Clear preview when panel unmounts
    useEffect(() => () => { onPreviewUpdate(null); }, []);  // eslint-disable-line react-hooks/exhaustive-deps

    // Load font whenever effective URL changes
    const effectiveUrl = useCustomUrl ? customUrl : params.fontUrl;
    useEffect(() => {
        if (!effectiveUrl) return;
        if (fontCacheRef.current[effectiveUrl]) {
            setFont(fontCacheRef.current[effectiveUrl]);
            setFontError(null);
            return;
        }
        setFontLoading(true);
        setFontError(null);
        loadFont(effectiveUrl)
            .then(f => { fontCacheRef.current[effectiveUrl] = f; setFont(f); })
            .catch(e => { setFont(null); setFontError(String(e)); })
            .finally(() => setFontLoading(false));
    }, [effectiveUrl]);

    // Register the same font file as a real, browser-usable CSS font (separately from the
    // opentype.js parse above, which only reads glyph paths -- it never makes a font renderable by
    // ordinary text) so the textarea below can preview in the EXACT picked font, not just its
    // generic ancestor. `previewFontReady` gates using PREVIEW_FONT_FAMILY at all -- until (or
    // unless) this resolves, the textarea's font-family stack's own generic fallback (below) is
    // what actually renders, so there's no broken/missing-glyph flash either way.
    const previewFontFaceRef = useRef<FontFace | null>(null);
    const [previewFontReady, setPreviewFontReady] = useState(false);
    useEffect(() => {
        setPreviewFontReady(false);
        if (previewFontFaceRef.current) {
            document.fonts.delete(previewFontFaceRef.current);
            previewFontFaceRef.current = null;
        }
        if (!effectiveUrl || typeof FontFace === 'undefined') return;
        let cancelled = false;
        const face = new FontFace(PREVIEW_FONT_FAMILY, `url(${JSON.stringify(effectiveUrl)})`);
        previewFontFaceRef.current = face;
        face.load()
            .then(loaded => {
                if (cancelled) return;
                document.fonts.add(loaded);
                setPreviewFontReady(true);
            })
            .catch(() => { /* falls back to the generic ancestor family below -- not an error worth surfacing */ });
        return () => { cancelled = true; };
    }, [effectiveUrl]);

    // The saved custom-font entry matching whichever URL is currently in effect, if any -- its own
    // `ancestor` field (adjustable, see fontPresets.ts) is the real source of truth once a custom
    // font has been saved; `adHocAncestor` only covers the not-yet-saved case.
    const currentCustomPreset = customFonts.find(f => f.url === effectiveUrl);
    const currentBuiltInPreset = FONT_PRESETS.find(f => f.url === effectiveUrl);
    const genericFamily = currentBuiltInPreset
        ? CATEGORY_GENERIC_FAMILY[currentBuiltInPreset.category]
        : CATEGORY_GENERIC_FAMILY[currentCustomPreset?.ancestor ?? adHocAncestor];
    const previewFontFamily = previewFontReady
        ? `'${PREVIEW_FONT_FAMILY}', ${genericFamily}`
        : genericFamily;

    // Recompute path and push live preview -- resolves through a Font Creator layer's own drawn
    // glyphs instead of opentype.js when `params.fontLayerId` is set (ROADMAP item 5).
    useEffect(() => {
        if (!params.text) { setPathD(''); onPreviewUpdate(null); return; }
        if (params.fontLayerId) {
            const d = resolveFontLayerPathD?.(params.fontLayerId, params.text, params.fontSize, params.charStyles) ?? '';
            setPathD(d);
            onPreviewUpdate(d || null);
            return;
        }
        if (!font) { setPathD(''); onPreviewUpdate(null); return; }
        try {
            const d = textToPathD(font, params.text, params.fontSize, params.letterSpacing, {
                charStyles: params.charStyles, lineHeightMult: params.lineHeightMult, textAlign: params.textAlign,
            });
            setPathD(d);
            onPreviewUpdate(d || null);
        } catch { setPathD(''); onPreviewUpdate(null); }
    }, [font, params.text, params.fontSize, params.letterSpacing, params.fontLayerId, resolveFontLayerPathD, // eslint-disable-line react-hooks/exhaustive-deps
        params.charStyles, params.lineHeightMult, params.textAlign]);

    const set = useCallback(<K extends keyof TextShapeParams>(k: K, v: TextShapeParams[K]) => {
        setParams(p => ({ ...p, [k]: v }));
    }, []);

    const setText = (newText: string) => {
        setParams(p => ({ ...p, text: newText, charStyles: resyncCharStyles(p.text, newText, p.charStyles) }));
    };

    /** Toggle one style flag over the current selection range: if EVERY selected character
     *  already has it on, turn it off for all of them; otherwise turn it on for all -- the
     *  standard word-processor convention. No-ops on an empty (collapsed) selection. */
    const toggleStyleOnSelection = (key: keyof CharStyle) => {
        const { start, end } = selectionRef.current;
        if (start === end) return;
        setParams(p => {
            const styles = [...(p.charStyles ?? Array(p.text.length).fill({}))];
            while (styles.length < p.text.length) styles.push({});
            const allOn = styles.slice(start, end).every(s => s?.[key]);
            for (let i = start; i < end; i++) styles[i] = { ...styles[i], [key]: !allOn };
            return { ...p, charStyles: styles };
        });
    };

    const handleInsert = () => {
        if (!pathD) return;
        onInsert({ ...params, fontUrl: effectiveUrl }, pathD);
        onPreviewUpdate(null);
        onClose();
    };

    const isEdit = !!initialParams;

    return (
        <div className="bg-white border-bottom" style={{ fontSize: '0.8rem' }}>
            {/* Header */}
            <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="fw-semibold" style={{ fontSize: '0.85rem' }}>
                    <span style={{ fontFamily: 'serif', fontWeight: 700, marginRight: '5px' }}>T</span>
                    {isEdit ? 'Edit Text' : 'Text'}
                </span>
                <Button variant="outline-secondary" size="sm"
                    onClick={() => { onPreviewUpdate(null); onClose(); }}
                    style={{ lineHeight: 1, padding: '1px 6px' }}>
                    ×
                </Button>
            </div>

            {/* Text input */}
            <Form.Group className="mb-2">
                <Form.Label style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '2px' }}>Text</Form.Label>
                <Form.Control
                    ref={textareaRef}
                    as="textarea"
                    size="sm"
                    rows={3}
                    value={params.text}
                    onChange={e => setText(e.target.value)}
                    onSelect={captureSelection}
                    onKeyUp={captureSelection}
                    onClick={captureSelection}
                    placeholder="Enter text… (newlines = new lines)"
                    style={{
                        fontSize: '0.82rem', resize: 'vertical', fontFamily: previewFontFamily,
                        textAlign: params.textAlign ?? 'left',
                    }}
                    autoFocus
                />
                {!currentBuiltInPreset && (
                    <div className="d-flex align-items-center gap-1 mt-1">
                        <span style={{ fontSize: '0.68rem', color: '#777' }}>Looks like:</span>
                        <Form.Select size="sm" style={{ fontSize: '0.72rem', width: 'auto' }}
                            value={currentCustomPreset?.ancestor ?? adHocAncestor}
                            onChange={e => {
                                const next = e.target.value as FontAncestor;
                                if (currentCustomPreset) setCustomFonts(setCustomFontAncestor(currentCustomPreset.url, next));
                                else setAdHocAncestor(next);
                            }}>
                            {FONT_ANCESTORS.map(a => <option key={a} value={a}>{a}</option>)}
                        </Form.Select>
                    </div>
                )}
            </Form.Group>

            {/* Style buttons -- ROADMAP: styles apply per LETTER, not to the whole text block,
                and this section should sit immediately below the text input (moved here from
                the bottom of the panel). Select a range in the textarea above, then click one of
                these to apply it to just that selection (word-processor convention: off if every
                selected char already has it, otherwise on). `onMouseDown`+`preventDefault` (not
                `onClick`) so clicking the button doesn't steal focus/collapse the textarea's own
                selection first. */}
            <Form.Group className="mb-2">
                <div className="d-flex align-items-center gap-2">
                    <ButtonGroup size="sm">
                        <Button
                            id="text-style-bold" variant="outline-secondary"
                            style={{ fontWeight: 700, fontSize: '0.78rem', padding: '2px 8px' }}
                            onMouseDown={e => { e.preventDefault(); toggleStyleOnSelection('bold'); }}
                        >B</Button>
                        <Button
                            id="text-style-italic" variant="outline-secondary"
                            style={{ fontStyle: 'italic', fontSize: '0.78rem', padding: '2px 8px' }}
                            onMouseDown={e => { e.preventDefault(); toggleStyleOnSelection('italic'); }}
                        >I</Button>
                        <Button
                            id="text-style-underline" variant="outline-secondary"
                            style={{ textDecoration: 'underline', fontSize: '0.78rem', padding: '2px 8px' }}
                            onMouseDown={e => { e.preventDefault(); toggleStyleOnSelection('underline'); }}
                        >U</Button>
                        <Button
                            id="text-style-strikethrough" variant="outline-secondary"
                            style={{ textDecoration: 'line-through', fontSize: '0.78rem', padding: '2px 8px' }}
                            onMouseDown={e => { e.preventDefault(); toggleStyleOnSelection('strikethrough'); }}
                        >S</Button>
                    </ButtonGroup>
                    {/* Per-selection font size (ROADMAP: "different font sizes within the same
                        text input") -- same selection-range mechanism as the style buttons above,
                        but SETS a value rather than toggling a flag, so there's no "off" state to
                        compute; shows the first selected character's own size (or the base
                        fontSize if unset) so re-opening a selection reflects what's already there. */}
                    <Form.Control type="number" size="sm" title="Font size for the current selection"
                        style={{ width: '4.2rem', fontSize: '0.75rem' }}
                        value={params.charStyles?.[selectionStart]?.fontSize ?? params.fontSize}
                        onChange={e => {
                            const { start, end } = selectionRef.current;
                            if (start === end) return;
                            const size = Math.max(1, parseFloat(e.target.value) || params.fontSize);
                            setParams(p => {
                                const styles = [...(p.charStyles ?? Array(p.text.length).fill({}))];
                                while (styles.length < p.text.length) styles.push({});
                                for (let i = start; i < end; i++) styles[i] = { ...styles[i], fontSize: size };
                                return { ...p, charStyles: styles };
                            });
                        }}
                    />
                </div>
            </Form.Group>

            {/* Paragraph alignment (ROADMAP: "linksbündig/centered/rechtsbündig/Blocksatz" --
                left/center/right/justify) -- applies to the whole text block, unlike the per-
                character style buttons above, so no selection is needed to use it. */}
            <Form.Group className="mb-2">
                <ButtonGroup size="sm">
                    {([
                        ['left', '⯇≡', 'Align left'],
                        ['center', '≡', 'Center'],
                        ['right', '≡⯈', 'Align right'],
                        ['justify', '☰', 'Justify (last line stays left-aligned)'],
                    ] as const).map(([value, icon, title]) => (
                        <Button key={value} id={`text-align-${value}`}
                            variant={(params.textAlign ?? 'left') === value ? 'secondary' : 'outline-secondary'}
                            title={title} style={{ fontSize: '0.78rem', padding: '2px 8px' }}
                            onClick={() => set('textAlign', value)}>
                            {icon}
                        </Button>
                    ))}
                </ButtonGroup>
            </Form.Group>

            {/* Font Creator layer picker -- ROADMAP item 5, first slice: render through a font
                layer's own drawn glyphs instead of an opentype.js browser font. Only shown when
                at least one font layer exists in the project. */}
            {fontLayerOptions && fontLayerOptions.length > 0 && (
                <Form.Group className="mb-1">
                    <Form.Label style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '2px' }}>
                        Use Font Creator layer
                    </Form.Label>
                    <Form.Select size="sm" value={params.fontLayerId ?? ''}
                        onChange={e => set('fontLayerId', e.target.value || undefined)}
                        style={{ fontSize: '0.78rem' }}>
                        <option value="">(browser font, below)</option>
                        {fontLayerOptions.map(fl => <option key={fl.id} value={fl.id}>{fl.name}</option>)}
                    </Form.Select>
                    {params.fontLayerId && (
                        <div className="text-muted mt-1" style={{ fontSize: '0.62rem' }}>
                            Single line only; doesn't yet compose that glyph's own rotation/stroke.
                        </div>
                    )}
                </Form.Group>
            )}

            {/* Font */}
            <Form.Group className="mb-1" style={params.fontLayerId ? { opacity: 0.5, pointerEvents: 'none' } : undefined}>
                <Form.Label style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '2px' }}>Font</Form.Label>
                {!useCustomUrl ? (
                    <div className="d-flex gap-1 align-items-center">
                        <Form.Select
                            size="sm"
                            value={params.fontUrl}
                            onChange={e => set('fontUrl', e.target.value)}
                            style={{ fontSize: '0.78rem' }}
                        >
                            {FONT_PRESET_CATEGORIES.map(cat => {
                                const entries = cat === 'Custom' ? customFonts : FONT_PRESETS.filter(f => f.category === cat);
                                if (entries.length === 0) return null;
                                return (
                                    <optgroup key={cat} label={cat}>
                                        {entries.map(f => (
                                            <option key={f.url} value={f.url}>{f.label}</option>
                                        ))}
                                    </optgroup>
                                );
                            })}
                        </Form.Select>
                        {customFonts.some(f => f.url === params.fontUrl) && (
                            <Button variant="outline-secondary" size="sm" title="Remove from Custom fonts"
                                style={{ fontSize: '0.7rem', padding: '2px 5px', flexShrink: 0 }}
                                onClick={() => setCustomFonts(removeCustomFontPreset(params.fontUrl))}>
                                ×
                            </Button>
                        )}
                    </div>
                ) : (
                    <div className="d-flex gap-1 align-items-center">
                        <Form.Control
                            size="sm"
                            value={customUrl}
                            onChange={e => setCustomUrl(e.target.value)}
                            placeholder=".ttf / .otf / .woff URL"
                            style={{ fontSize: '0.78rem' }}
                        />
                        <Button variant="outline-secondary" size="sm" title="Save to Custom fonts"
                            disabled={!customUrl || currentUrlIsCustomSaved}
                            style={{ fontSize: '0.7rem', padding: '2px 5px', flexShrink: 0, whiteSpace: 'nowrap' }}
                            onClick={() => {
                                const label = window.prompt('Name for this custom font?', customUrl.split('/').pop() || customUrl);
                                if (label === null) return;
                                setCustomFonts(addCustomFontPreset(label, customUrl, adHocAncestor));
                            }}>
                            {currentUrlIsCustomSaved ? 'Saved' : '+ Save'}
                        </Button>
                    </div>
                )}
                <Form.Check
                    type="checkbox"
                    id="text-custom-url"
                    checked={useCustomUrl}
                    onChange={e => setUseCustomUrl(e.target.checked)}
                    label="Custom URL"
                    className="mt-1"
                    style={{ fontSize: '0.72rem', color: '#666' }}
                />
            </Form.Group>

            {/* Font size / letter spacing / row spacing -- all joystick-style rate sliders
                (ROADMAP: "same type of joystick like zoomslider" + "the alternative option to
                input the number directly"), more compact than 3 separate labeled Form.Range rows.
                Size uses the default multiplicative scaling (always positive); letter-spacing and
                row-spacing use `additiveRatePerSec` instead -- multiplicative scaling can never
                move a value away from exactly 0, which letter-spacing's own default is. */}
            <div className="mb-2" style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <JoystickSlider
                    label="Size" unit="" inline editable
                    value={params.fontSize} min={1} max={10000000}
                    onChange={v => set('fontSize', Math.round(v))}
                />
                <JoystickSlider
                    label="Spacing" unit="" inline editable
                    value={params.letterSpacing} min={-100000} max={100000} additiveRatePerSec={400}
                    onChange={v => set('letterSpacing', Math.round(v))}
                />
                <JoystickSlider
                    label="Row ht" unit="×" inline editable
                    value={params.lineHeightMult ?? 1.2} min={-100} max={1000} additiveRatePerSec={1}
                    onChange={v => set('lineHeightMult', Math.round(v * 100) / 100)}
                />
            </div>

            {fontError && (
                <div style={{ color: '#dc3545', fontSize: '0.72rem', marginBottom: '6px', wordBreak: 'break-word' }}>
                    {fontError}
                </div>
            )}
            {fontLoading && (
                <div style={{ color: '#888', fontSize: '0.72rem', marginBottom: '6px' }}>
                    Loading font…
                </div>
            )}

            {/* Insert button */}
            <Button
                size="sm"
                variant="primary"
                onClick={handleInsert}
                disabled={!pathD || fontLoading}
                style={{ width: '100%', fontSize: '0.8rem' }}
            >
                {isEdit ? 'Update' : 'Insert'}
            </Button>
        </div>
    );
}

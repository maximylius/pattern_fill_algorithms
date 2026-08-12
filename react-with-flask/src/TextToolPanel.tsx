import { useState, useEffect, useRef, useCallback } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { TextShapeParams } from './types';

// ---------------------------------------------------------------------------
// opentype.js — lazy-loaded so the heavy wasm bundle only loads on first use
// ---------------------------------------------------------------------------
import type { Font } from 'opentype.js';
type OTFont = Font;

async function loadFont(url: string): Promise<OTFont> {
    const opentype = await import('opentype.js');
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching font from ${url}`);
    const buffer = await res.arrayBuffer();
    return opentype.parse(buffer);
}

function textToPathD(font: OTFont, text: string, fontSize: number, letterSpacing: number): string {
    if (!text) return '';
    const lineHeight = fontSize * 1.2;
    const lines = text.split('\n');
    return lines.flatMap((line, i) => {
        if (!line.trim()) return [];
        const path = font.getPath(line, 0, i * lineHeight, fontSize, { letterSpacing: letterSpacing / 1000 });
        const svg = path.toSVG(2);
        const m = svg.match(/\sd="([^"]+)"/);
        return m ? [m[1]] : [];
    }).join(' ');
}

// ---------------------------------------------------------------------------
// Font presets — jsDelivr/@fontsource WOFF (opentype.js supports WOFF natively)
// ---------------------------------------------------------------------------
const FONT_PRESETS: { label: string; url: string }[] = [
    { label: 'Roboto Regular',     url: 'https://cdn.jsdelivr.net/npm/@fontsource/roboto/files/roboto-latin-400-normal.woff' },
    { label: 'Open Sans Regular',  url: 'https://cdn.jsdelivr.net/npm/@fontsource/open-sans/files/open-sans-latin-400-normal.woff' },
    { label: 'Lato Regular',       url: 'https://cdn.jsdelivr.net/npm/@fontsource/lato/files/lato-latin-400-normal.woff' },
    { label: 'Montserrat Regular', url: 'https://cdn.jsdelivr.net/npm/@fontsource/montserrat/files/montserrat-latin-400-normal.woff' },
];

// ---------------------------------------------------------------------------
// SVG path 'd' → rings — used by P_Shapes insertTextShape()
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

// ---------------------------------------------------------------------------
// Panel component
// ---------------------------------------------------------------------------

const DEFAULT_PARAMS: TextShapeParams = {
    text: 'Hello',
    fontUrl: FONT_PRESETS[0].url,
    fontSize: 500,
    letterSpacing: 0,
};

export type TextToolPanelProps = {
    onClose: () => void;
    /** Called with the path 'd' string whenever it changes (live preview in main SVG) */
    onPreviewUpdate: (pathD: string | null) => void;
    /** Called to insert/update the shape */
    onInsert: (params: TextShapeParams, pathD: string) => void;
    /** When set: panel is in edit mode for an existing text shape */
    initialParams?: TextShapeParams;
};

export default function TextToolPanel({ onClose, onPreviewUpdate, onInsert, initialParams }: TextToolPanelProps) {
    const [params, setParams] = useState<TextShapeParams>(initialParams ?? DEFAULT_PARAMS);
    const [customUrl, setCustomUrl] = useState('');
    const [useCustomUrl, setUseCustomUrl] = useState(false);
    const [font, setFont] = useState<OTFont | null>(null);
    const [fontLoading, setFontLoading] = useState(false);
    const [fontError, setFontError] = useState<string | null>(null);
    const [pathD, setPathD] = useState('');
    const fontCacheRef = useRef<Record<string, OTFont>>({});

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

    // Recompute path and push live preview
    useEffect(() => {
        if (!font || !params.text) { setPathD(''); onPreviewUpdate(null); return; }
        try {
            const d = textToPathD(font, params.text, params.fontSize, params.letterSpacing);
            setPathD(d);
            onPreviewUpdate(d || null);
        } catch { setPathD(''); onPreviewUpdate(null); }
    }, [font, params.text, params.fontSize, params.letterSpacing]); // eslint-disable-line react-hooks/exhaustive-deps

    const set = useCallback(<K extends keyof TextShapeParams>(k: K, v: TextShapeParams[K]) => {
        setParams(p => ({ ...p, [k]: v }));
    }, []);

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
                    as="textarea"
                    size="sm"
                    rows={3}
                    value={params.text}
                    onChange={e => set('text', e.target.value)}
                    placeholder="Enter text… (newlines = new lines)"
                    style={{ fontSize: '0.82rem', resize: 'vertical' }}
                    autoFocus
                />
            </Form.Group>

            {/* Font */}
            <Form.Group className="mb-1">
                <Form.Label style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '2px' }}>Font</Form.Label>
                {!useCustomUrl ? (
                    <Form.Select
                        size="sm"
                        value={params.fontUrl}
                        onChange={e => set('fontUrl', e.target.value)}
                        style={{ fontSize: '0.78rem' }}
                    >
                        {FONT_PRESETS.map(f => (
                            <option key={f.url} value={f.url}>{f.label}</option>
                        ))}
                    </Form.Select>
                ) : (
                    <Form.Control
                        size="sm"
                        value={customUrl}
                        onChange={e => setCustomUrl(e.target.value)}
                        placeholder=".ttf / .otf / .woff URL"
                        style={{ fontSize: '0.78rem' }}
                    />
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

            {/* Font size */}
            <Form.Group className="mb-1">
                <Form.Label style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '0' }}>
                    Size: {params.fontSize}
                </Form.Label>
                <Form.Range
                    min={50} max={3000} step={10}
                    value={params.fontSize}
                    onChange={e => set('fontSize', Number(e.target.value))}
                />
            </Form.Group>

            {/* Letter spacing */}
            <Form.Group className="mb-2">
                <Form.Label style={{ fontSize: '0.75rem', fontWeight: 600, marginBottom: '0' }}>
                    Letter spacing: {params.letterSpacing}
                </Form.Label>
                <Form.Range
                    min={-200} max={800} step={10}
                    value={params.letterSpacing}
                    onChange={e => set('letterSpacing', Number(e.target.value))}
                />
            </Form.Group>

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

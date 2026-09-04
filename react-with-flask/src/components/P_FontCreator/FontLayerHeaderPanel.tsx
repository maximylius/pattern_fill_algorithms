import type { RefObject } from 'react';
import { Button, Form } from 'react-bootstrap';
import { useEditorStore } from '../../stores/editorStore';
import { FONT_PRESETS, FONT_PRESET_CATEGORIES, getCustomFontPresets } from '../../fontPresets';
import { loadBaseFontFromArrayBuffer, loadBaseFontFromUrl, extractFontMetrics, buildDefaultGlyphSet } from './loadBaseFont';
import type { FontLayerMeta } from '../P_Shapes/LayerList/useUnifiedLayers';
import type { FontBaseMetrics, GlyphData, ShapeRings } from '../../types';

export type PendingBaseFont = {
    baseFont: FontBaseMetrics;
    glyphs: Record<number, GlyphData>;
    watermarks: Record<number, ShapeRings | null>;
    advanceWidths: Record<number, number>;
};

interface FontLayerHeaderPanelProps {
    activeFontLayer: FontLayerMeta;
    uniUpdateLayerProps: (id: string, props: Partial<FontLayerMeta>) => void;
    saveProjectToBackend: (name: string, projectIdOverride?: string, props?: Record<string, unknown>) => Promise<void>;
    fontPresetLoading: boolean;
    setFontPresetLoading: (v: boolean) => void;
    fontFileInputRef: RefObject<HTMLInputElement | null>;
    pendingBaseFont: PendingBaseFont | null;
    setPendingBaseFont: (v: PendingBaseFont | null) => void;
    applyPendingBaseFont: (pending: PendingBaseFont) => void;
}

/** Font layer header: name input + Save, open-source preset picker, local font-file upload, and
 *  the "pending base font" apply/cancel banner shown once a new font has been picked but not yet
 *  applied. Extracted verbatim out of P_Shapes.tsx (ROADMAP's P_Shapes extraction item -- pick up
 *  opportunistically whenever a self-contained JSX cluster is found) -- `pendingBaseFont` itself
 *  stayed in P_Shapes.tsx since it's also read by the sibling glyph-grid panel (its preview
 *  watermarks/baseFont/advanceWidths), so this component takes it (and its setter) as props
 *  rather than owning it locally. */
export default function FontLayerHeaderPanel({
    activeFontLayer, uniUpdateLayerProps, saveProjectToBackend, fontPresetLoading, setFontPresetLoading,
    fontFileInputRef, pendingBaseFont, setPendingBaseFont, applyPendingBaseFont,
}: FontLayerHeaderPanelProps) {
    return (
        <div className="p-2 border-bottom">
            <div className="d-flex align-items-center gap-1 mb-1">
                <Form.Control size="sm" value={activeFontLayer.name}
                    placeholder="Font name"
                    onChange={e => uniUpdateLayerProps(activeFontLayer.id, { name: e.target.value })}
                    style={{ fontSize: '0.75rem', flex: 1 }} />
                <Button size="sm" variant="outline-primary" style={{ fontSize: '0.65rem', flexShrink: 0 }}
                    title="Save the font (project save)"
                    onClick={() => {
                        const { currentProjectId, currentProjectName } = useEditorStore.getState();
                        void saveProjectToBackend(currentProjectName || activeFontLayer.name, currentProjectId ?? undefined);
                    }}>
                    Save
                </Button>
            </div>
            <div className="d-flex align-items-center gap-1">
                <Form.Select size="sm" style={{ fontSize: '0.75rem', flex: 1 }} value=""
                    disabled={fontPresetLoading}
                    onChange={async e => {
                        const url = e.target.value;
                        if (!url) return;
                        const preset = [...getCustomFontPresets(), ...FONT_PRESETS].find(f => f.url === url);
                        setFontPresetLoading(true);
                        try {
                            const font = await loadBaseFontFromUrl(url);
                            const baseFont = extractFontMetrics(font, font.names?.fontFamily?.en || preset?.label || 'Unknown', font.names?.fontSubfamily?.en || 'Regular');
                            const { glyphs, watermarks, advanceWidths } = buildDefaultGlyphSet(font);
                            setPendingBaseFont({ baseFont, glyphs, watermarks, advanceWidths });
                        } catch (err) {
                            useEditorStore.getState().setApiError(`Failed to load font: ${String(err)}`);
                        } finally {
                            setFontPresetLoading(false);
                        }
                    }}>
                    <option value="">{fontPresetLoading ? 'Loading…' : 'Load an open-source font…'}</option>
                    {/* ROADMAP: "Custom" section also shows here, not just the Text tool's own font
                        dropdown -- both share the same localStorage-backed list (fontPresets.ts). */}
                    {FONT_PRESET_CATEGORIES.map(cat => {
                        const entries = cat === 'Custom' ? getCustomFontPresets() : FONT_PRESETS.filter(f => f.category === cat);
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
                <input ref={fontFileInputRef} type="file" accept=".ttf,.otf,.woff,.woff2" style={{ display: 'none' }}
                    onChange={async e => {
                        const file = (e.target as HTMLInputElement).files?.[0];
                        if (!file) return;
                        const buffer = await file.arrayBuffer();
                        const font = await loadBaseFontFromArrayBuffer(buffer);
                        const baseFont = extractFontMetrics(font, font.names?.fontFamily?.en || file.name, font.names?.fontSubfamily?.en || 'Regular');
                        const { glyphs, watermarks, advanceWidths } = buildDefaultGlyphSet(font);
                        setPendingBaseFont({ baseFont, glyphs, watermarks, advanceWidths });
                    }} />
                <Button size="sm" variant="outline-secondary" style={{ flexShrink: 0, padding: '2px 8px' }}
                    title={'Or load a local font file. Local font files (.ttf/.otf) live in C:\\Windows\\Fonts on Windows, or in Word/PowerPoint\'s font picker (right-click a font there → "Open file location").'}
                    onClick={() => fontFileInputRef.current?.click()}>
                    📁
                </Button>
            </div>
            {pendingBaseFont && (
                <div className="mt-2 p-1" style={{ background: '#fff3cd', borderRadius: 4 }}>
                    <small className="d-block mb-1">
                        Pending: {pendingBaseFont.baseFont.sourceFamilyName} — {pendingBaseFont.baseFont.sourceStyleName}
                    </small>
                    <Button size="sm" variant="primary" style={{ fontSize: '0.68rem' }}
                        onClick={() => applyPendingBaseFont(pendingBaseFont)}>
                        Set as Default
                    </Button>{' '}
                    <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem' }}
                        onClick={() => setPendingBaseFont(null)}>
                        Cancel
                    </Button>
                </div>
            )}
            {activeFontLayer.baseFont && (
                <small className="text-muted d-block mt-1">
                    Current: {activeFontLayer.baseFont.sourceFamilyName} — {activeFontLayer.baseFont.sourceStyleName}
                </small>
            )}
        </div>
    );
}

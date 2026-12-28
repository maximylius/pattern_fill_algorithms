import { useState } from 'react';
import { FormControl } from '../../ui/FormControl';
import { Tip } from '../../ui/Tooltip';
import { Badge } from '../../ui/Badge';
import { GlassKey } from './GlassKey';
import { TbGrid4X4 } from 'react-icons/tb';
import { VscDebugBreakpointData } from 'react-icons/vsc';
import { FaLayerGroup, FaListUl } from 'react-icons/fa';
import { ZoomInputUI } from '../ZoomTools/ZoomInput';
import { GlassFrame } from '../FloatingPanels/GlassFrame';
import { resolveGoToInput, unicodeToChar } from '../../P_FontCreator/glyphCharacterSet';
import '../../../styles/zoom-slider.css';

interface ShapeFooterProps {
    showGrid: boolean;
    setShowGrid: React.Dispatch<React.SetStateAction<boolean>>;
    selectVertices: boolean;
    toggleSelectVertices: () => void;
    shapesInteractable: boolean;
    toggleShapesInteractable: () => void;
    onFitToShapes: () => void;
    showImageBackground?: boolean;
    /** Whether any image layer holds an image: the background toggle does nothing without one and is disabled. */
    hasImageLayerImage?: boolean;
    setShowImageBackground?: (v: boolean) => void;
    cursorPosRef?: React.RefObject<HTMLSpanElement | null>;
    children?: React.ReactNode;
    /** Font Creator: Go-To field, always reflecting the currently focused glyph -- moved here
     *  from an earlier side-panel version per the explicit ask ("the 'Go to' should be located in
     *  the footer and it shall always display the glyph that is currently focused"). Undefined
     *  (not font mode) hides the whole control. */
    fontGoTo?: {
        focusedUnicode: number | null;
        onGoTo: (unicode: number) => void;
    };
    /** ROADMAP ("the layers shall have an icon in the footer... when clicked it opens the layers
     *  panel in a window"): opens the Layers `FloatingPanel` instance. Undefined hides the button
     *  (not expected in practice, but keeps this footer usable standalone/in tests). ROADMAP 31:
     *  moved to the very right of the footer (next to the cursor-position readout), and shows a
     *  badge with the current layer count. */
    onOpenLayers?: () => void;
    layerCount?: number;
    /** ROADMAP ("the shapes list shall have a button next to the layers button and also having a
     *  number indicating how many elements it has"): opens the Shapes List `FloatingPanel`
     *  instance (ShapesList moved out of the old fixed right-side column into this panel). */
    onOpenShapesList?: () => void;
    shapeCount?: number;
    /** ROADMAP ("come up with a symbol for channel and move that button to the footer to the left
     *  of the shapes list"): opens the Channels `FloatingPanel` instance (moved out of the canvas
     *  header). Undefined hides the button. */
    onOpenChannels?: () => void;
    channelsActive?: boolean;
    /** ROADMAP ("then you should add the count badge to channels aswell"): matches the existing
     *  shapeCount/layerCount badge convention. */
    channelCount?: number;
}

/** A dedicated "Channels" glyph (ROADMAP: "come up with a symbol for channel") -- one source node
 *  fanning out to 3 bound sink nodes, depicting "one shared value, several params bind to it"
 *  rather than a generic share/link icon that doesn't carry that fan-out meaning. */
function ChannelsIcon() {
    return (
        <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
            <circle cx="1.6" cy="5" r="1.3" fill="currentColor" />
            <line x1="2.8" y1="4.4" x2="7.2" y2="1.8" stroke="currentColor" strokeWidth="0.6" />
            <line x1="2.8" y1="5" x2="7.2" y2="5" stroke="currentColor" strokeWidth="0.6" />
            <line x1="2.8" y1="5.6" x2="7.2" y2="8.2" stroke="currentColor" strokeWidth="0.6" />
            <circle cx="8" cy="1.8" r="1" fill="none" stroke="currentColor" strokeWidth="0.7" />
            <circle cx="8" cy="5" r="1" fill="none" stroke="currentColor" strokeWidth="0.7" />
            <circle cx="8" cy="8.2" r="1" fill="none" stroke="currentColor" strokeWidth="0.7" />
        </svg>
    );
}

export default function ShapeFooter({
    showGrid, setShowGrid,
    selectVertices, toggleSelectVertices,
    shapesInteractable, toggleShapesInteractable,
    onFitToShapes,
    showImageBackground,
    hasImageLayerImage = true,
    setShowImageBackground,
    cursorPosRef,
    children,
    fontGoTo,
    onOpenLayers,
    layerCount,
    onOpenShapesList,
    shapeCount,
    onOpenChannels,
    channelsActive,
    channelCount,
}: ShapeFooterProps) {
    const [goToDraft, setGoToDraft] = useState('');
    return (
        <>
            {children}
            <GlassFrame edge="footer">

                {/* ROADMAP (direct ask: "rework the footer into three groups: the first group[s]
                    are the first four buttons, give them a little bit more space between each
                    other. the second [group] is the zoom window including fit to shapes -- grouped
                    in the center. to the right shall the remaining three buttons be located, give
                    them a little space between each other and to the edge"): exactly 3 direct
                    children here now, matching `.glass-frame-content--footer`'s own 3-column grid
                    (glass.css) -- left region self-aligns start, center region centers regardless
                    of how wide the side regions are, right region self-aligns end. Un-grouped
                    (dropped the `group="..."` merged-button-group look this footer had before) in
                    favor of a real `gap`, per this specific ask. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Tip side="top" content={`${!showGrid ? 'Hide' : 'Show'} background grid`}>
                        <GlassKey active={!showGrid} onClick={() => setShowGrid(v => !v)}>
                            <TbGrid4X4 />
                        </GlassKey>
                    </Tip>
                    <Tip side="top" content={`${selectVertices ? 'Disable' : 'Enable'} vertex selection`}>
                        <GlassKey active={!selectVertices} onClick={toggleSelectVertices}>
                            <VscDebugBreakpointData />
                        </GlassKey>
                    </Tip>
                    <Tip side="top" content={`${shapesInteractable ? 'Disable' : 'Enable'} shape interaction`}>
                        <GlassKey active={!shapesInteractable} onClick={toggleShapesInteractable}>
                            <VscDebugBreakpointData />
                        </GlassKey>
                    </Tip>

                    {setShowImageBackground !== undefined && (
                        <Tip side="top" content={hasImageLayerImage ? `Image background ${!showImageBackground ? 'on' : 'off'}` : 'Image background (no image inserted yet)'}>
                            <GlassKey active={hasImageLayerImage && !showImageBackground} disabled={!hasImageLayerImage} onClick={() => { if (hasImageLayerImage) setShowImageBackground!(!showImageBackground); }}>
                                <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                                    <rect x="0.5" y="0.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="0.7"/>
                                    <circle cx="3" cy="3" r="1.2" fill="currentColor" fillOpacity="0.5"/>
                                    <polyline points="1,8 3.5,5 5.5,6.5 8,3.5 9.5,5" fill="none" stroke="currentColor" strokeWidth="0.8"/>
                                </svg>
                            </GlassKey>
                        </Tip>
                    )}

                    {fontGoTo && (
                        <>
                            <div style={{ width: 1, alignSelf: 'stretch', background: '#dee2e6' }} />
                            <FormControl size="sm" placeholder="Go to glyph"
                                key={fontGoTo.focusedUnicode ?? 'none'}
                                defaultValue={fontGoTo.focusedUnicode != null ? unicodeToChar(fontGoTo.focusedUnicode) : ''}
                                onChange={e => setGoToDraft(e.target.value)}
                                onKeyDown={e => {
                                    if (e.key !== 'Enter') return;
                                    const unicode = resolveGoToInput(goToDraft || (e.target as HTMLInputElement).value);
                                    if (unicode != null) fontGoTo.onGoTo(unicode);
                                    setGoToDraft('');
                                }}
                                style={{ width: '9rem', fontSize: '0.78rem' }} />
                        </>
                    )}
                </div>

                {/* Center region: zoom + fit-to-shapes, the 3-group ask's own "grouped in the
                    center" middle column. Wrapped in a real single div -- `ZoomInputUI` itself
                    renders multiple top-level sibling elements (not one wrapped element), which
                    would otherwise silently break the "exactly 3 direct children" the 3-column
                    grid (glass.css) depends on -- caught live (children 4/5/6 wrapped into a
                    second implicit grid row instead of landing in the center column). */}
                <div style={{ display: 'flex', alignItems: 'center' }}>
                    <ZoomInputUI onFitToShapes={onFitToShapes} />
                </div>

                {/* Right region: cursor position readout + Channels/Shapes List/Layers, with a
                    little space between the buttons themselves and to the footer's own right edge
                    (the region's own `paddingRight` covers "to the edge" -- `justify-self: end`
                    on this whole region, from glass.css, already keeps it flush otherwise). */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingRight: '6px' }}>
                    <div style={{ fontFamily: 'monospace', fontSize: '0.72rem', color: '#888', minWidth: '110px', textAlign: 'right', userSelect: 'none' }}>
                        <span ref={cursorPosRef} />
                    </div>

                    {/* ROADMAP ("come up with a symbol for channel and move that button to the
                        footer to the left of the shapes list"): moved here from the canvas
                        header. */}
                    {onOpenChannels && (
                        <Tip side="top" content="Channels: shared value sources any shape's params can bind to -- one named source, many consumers">
                            <GlassKey active={channelsActive}
                                id="tool-channels" onClick={onOpenChannels}>
                                <ChannelsIcon />
                                {/* ROADMAP ("then you should add the count badge to channels
                                    aswell"): same convention as Shapes List/Layers below. */}
                                {typeof channelCount === 'number' && channelCount > 0 && (
                                    <Badge style={{ position: 'absolute', top: 0, right: 0, transform: 'translate(-10%,10%)', fontSize: '0.55rem' }}>
                                        {channelCount}
                                    </Badge>
                                )}
                            </GlassKey>
                        </Tip>
                    )}

                    {/* ROADMAP ("the shapes list shall have a button next to the layers button"):
                        sits immediately left of Layers -- both at the far right of the footer, not
                        scattered among the grid/vertex/interactable toggles on the left. */}
                    {onOpenShapesList && (
                        <Tip side="top" content="Shapes List: every shape on the active layer, with click-to-select and quick actions">
                            <GlassKey
                                id="footer-open-shapes-list" onClick={onOpenShapesList}>
                                <FaListUl />
                                {/* ROADMAP ("the number badge on the channels, shapes list, and
                                    layers shall move 20% down"): -50% put the badge dead-center on
                                    the button's own top-right corner; -30% keeps it in the same
                                    spot but 20 percentage points (of the badge's own height)
                                    lower. */}
                                {typeof shapeCount === 'number' && shapeCount > 0 && (
                                    <Badge style={{ position: 'absolute', top: 0, right: 0, transform: 'translate(-10%,10%)', fontSize: '0.55rem' }}>
                                        {shapeCount}
                                    </Badge>
                                )}
                            </GlassKey>
                        </Tip>
                    )}

                    {onOpenLayers && (
                        <Tip side="top" content="Layers: stacked drawing surfaces -- reorder, hide, or isolate groups of shapes">
                            <GlassKey
                                id="footer-open-layers" onClick={onOpenLayers}>
                                <FaLayerGroup />
                                {typeof layerCount === 'number' && layerCount > 0 && (
                                    <Badge style={{ position: 'absolute', top: 0, right: 0, transform: 'translate(-10%,10%)', fontSize: '0.55rem' }}>
                                        {layerCount}
                                    </Badge>
                                )}
                            </GlassKey>
                        </Tip>
                    )}
                </div>
        </GlassFrame>
        </>
    );
}

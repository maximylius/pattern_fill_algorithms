import { useState } from 'react';
import { Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { TbGrid4X4 } from 'react-icons/tb';
import { VscDebugBreakpointData } from 'react-icons/vsc';
import { ZoomInputUI } from '../ZoomTools/ZoomInput';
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
}

export default function ShapeFooter({
    showGrid, setShowGrid,
    selectVertices, toggleSelectVertices,
    shapesInteractable, toggleShapesInteractable,
    onFitToShapes,
    showImageBackground,
    setShowImageBackground,
    cursorPosRef,
    children,
    fontGoTo,
}: ShapeFooterProps) {
    const [goToDraft, setGoToDraft] = useState('');
    return (
        <>
            {children}
            <div className="d-flex align-items-center justify-content-center gap-2 px-2 border-top bg-light"
                style={{ flexShrink: 0, height: '2.5rem' }}>

                <OverlayTrigger placement="top" overlay={<Tooltip>Show Grid</Tooltip>}>
                    <Button variant={showGrid ? 'secondary' : 'outline-secondary'} size="sm"
                        onClick={() => setShowGrid(v => !v)}>
                        <TbGrid4X4 />
                    </Button>
                </OverlayTrigger>
                <OverlayTrigger placement="top" overlay={<Tooltip>Select Vertices</Tooltip>}>
                    <Button variant={selectVertices ? 'secondary' : 'outline-secondary'} size="sm"
                        onClick={toggleSelectVertices}>
                        <VscDebugBreakpointData />
                    </Button>
                </OverlayTrigger>
                <OverlayTrigger placement="top" overlay={<Tooltip>Shapes Interactable</Tooltip>}>
                    <Button variant={shapesInteractable ? 'secondary' : 'outline-secondary'} size="sm"
                        onClick={toggleShapesInteractable}>
                        <VscDebugBreakpointData />
                    </Button>
                </OverlayTrigger>

                {fontGoTo && (
                    <>
                        <div className="vr" />
                        <Form.Control size="sm" placeholder="Go to glyph"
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

                {setShowImageBackground !== undefined && (
                    <OverlayTrigger placement="top" overlay={<Tooltip>Image background {showImageBackground ? 'on' : 'off'}</Tooltip>}>
                        <Button variant={showImageBackground ? 'secondary' : 'outline-secondary'} size="sm"
                            onClick={() => setShowImageBackground!(!showImageBackground)}>
                            <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                                <rect x="0.5" y="0.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" strokeWidth="0.7"/>
                                <circle cx="3" cy="3" r="1.2" fill="currentColor" fillOpacity="0.5"/>
                                <polyline points="1,8 3.5,5 5.5,6.5 8,3.5 9.5,5" fill="none" stroke="currentColor" strokeWidth="0.8"/>
                            </svg>
                        </Button>
                    </OverlayTrigger>
                )}

                <ZoomInputUI onFitToShapes={onFitToShapes} />

                <div style={{ marginLeft: 'auto', fontFamily: 'monospace', fontSize: '0.72rem', color: '#888', minWidth: '110px', textAlign: 'right', userSelect: 'none' }}>
                    <span ref={cursorPosRef} />
                </div>
            </div>
        </>
    );
}

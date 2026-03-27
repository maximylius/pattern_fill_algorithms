import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaUndo, FaRedo } from 'react-icons/fa';
import { TbGrid4X4 } from 'react-icons/tb';
import { VscDebugBreakpointData } from 'react-icons/vsc';
import { MdOutlineZoomOutMap } from 'react-icons/md';

interface ShapeFooterProps {
    zoom: number;
    setZoom: React.Dispatch<React.SetStateAction<number>>;
    zoomStr: string;
    setZoomStr: (s: string) => void;
    zoomInputActiveRef: React.MutableRefObject<boolean>;
    showGrid: boolean;
    setShowGrid: React.Dispatch<React.SetStateAction<boolean>>;
    selectVertices: boolean;
    onToggleSelectVertices: () => void;
    canUndo: boolean;
    canRedo: boolean;
    onUndo: React.MouseEventHandler;
    onRedo: React.MouseEventHandler;
    onFitToShapes: () => void;
}

export default function ShapeFooter({
    zoom, setZoom, zoomStr, setZoomStr, zoomInputActiveRef,
    showGrid, setShowGrid,
    selectVertices, onToggleSelectVertices,
    canUndo, canRedo, onUndo, onRedo,
    onFitToShapes,
}: ShapeFooterProps) {
    return (
        <>
            <div className="d-flex align-items-center justify-content-center gap-2 px-2 border-top bg-light"
                style={{ flexShrink: 0, height: '2.5rem' }}>

                <OverlayTrigger placement="top" overlay={<Tooltip>Undo</Tooltip>}>
                    <Button variant="outline-secondary" size="sm" onClick={onUndo} disabled={!canUndo}><FaUndo /></Button>
                </OverlayTrigger>
                <OverlayTrigger placement="top" overlay={<Tooltip>Redo</Tooltip>}>
                    <Button variant="outline-secondary" size="sm" onClick={onRedo} disabled={!canRedo}><FaRedo /></Button>
                </OverlayTrigger>

                <div className="vr" />

                <OverlayTrigger placement="top" overlay={<Tooltip>Show Grid</Tooltip>}>
                    <Button variant={showGrid ? 'secondary' : 'outline-secondary'} size="sm"
                        onClick={() => setShowGrid(v => !v)}>
                        <TbGrid4X4 />
                    </Button>
                </OverlayTrigger>
                <OverlayTrigger placement="top" overlay={<Tooltip>Select Vertices</Tooltip>}>
                    <Button variant={selectVertices ? 'secondary' : 'outline-secondary'} size="sm"
                        onClick={onToggleSelectVertices}>
                        <VscDebugBreakpointData />
                    </Button>
                </OverlayTrigger>

                <div className="vr" />

                <OverlayTrigger placement="top" overlay={<Tooltip>Zoom Out</Tooltip>}>
                    <Button variant="outline-secondary" size="sm" onClick={() => setZoom(prev => Math.max(0.1, prev * 0.9))}>-</Button>
                </OverlayTrigger>
                <input type="range" min="0.1" max="10" step="0.1" value={zoom}
                    onChange={(e) => setZoom(parseFloat(e.target.value))}
                    style={{ width: '160px' }} />
                <OverlayTrigger placement="top" overlay={<Tooltip>Zoom In</Tooltip>}>
                    <Button variant="outline-secondary" size="sm" onClick={() => setZoom(prev => Math.min(10, prev * 1.1))}>+</Button>
                </OverlayTrigger>
                <input type="number" value={zoomStr}
                    onFocus={() => { zoomInputActiveRef.current = true; }}
                    onChange={(e) => setZoomStr(e.target.value)}
                    onBlur={(e) => {
                        zoomInputActiveRef.current = false;
                        const v = parseFloat(e.target.value);
                        if (!isNaN(v)) setZoom(Math.max(0.001, Math.min(1000, v)));
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    className="form-control form-control-sm" style={{ width: '64px' }} step="any" />
                <OverlayTrigger placement="top" overlay={<Tooltip>Fit to Shapes</Tooltip>}>
                    <Button variant="outline-secondary" size="sm" onClick={onFitToShapes}><MdOutlineZoomOutMap /></Button>
                </OverlayTrigger>
            </div>
        </>
    );
}

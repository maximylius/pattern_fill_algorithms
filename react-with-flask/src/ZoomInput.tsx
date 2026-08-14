import { useEffect, useState, createContext, useContext, ReactNode, memo, useCallback, useMemo } from 'react';
import { OverlayTrigger, Tooltip, Button } from 'react-bootstrap';
import { FaExpand } from 'react-icons/fa';

interface ZoomContextType {
    zoom: number;
    setZoom: (zoom: number | ((prev: number) => number)) => void;
}

const ZoomContext = createContext<ZoomContextType | undefined>(undefined);

export function useZoom() {
    const context = useContext(ZoomContext);
    if (!context) throw new Error('useZoom must be used within ZoomProvider');
    return context;
}

/** ZoomProvider mounts inside ShapeFooter, below the canvas in the component tree -- P_Shapes.tsx
 *  itself can't call useZoom() directly since it isn't a descendant. Rendered as a ShapeFooter
 *  `children` (which ShapeFooter mounts INSIDE ZoomProvider), this bridges the context's real
 *  setZoom back up to P_Shapes via a plain callback ref, so e.g. a canvas wheel-zoom handler can
 *  drive the same single source of truth the zoom slider uses instead of fighting it. */
export function ZoomBridge({ onReady }: { onReady: (setZoom: ZoomContextType['setZoom']) => void }) {
    const { setZoom } = useZoom();
    useEffect(() => { onReady(setZoom); }, [setZoom, onReady]);
    return null;
}

interface ZoomProviderProps {
    children: ReactNode;
    onZoomChange?: (zoom: number) => void;
}

export default function ZoomProvider({ children, onZoomChange }: ZoomProviderProps) {
    const [zoom, setZoomState] = useState<number>(4);

    // Update --zoom CSS variable when zoom changes
    useEffect(() => {
        document.documentElement.style.setProperty('--zoom', String(zoom));
        onZoomChange?.(zoom);
    }, [zoom, onZoomChange]);

    // Stable setZoom function using useCallback to prevent context value recreation on every render
    const setZoom = useCallback((newZoom: number | ((prev: number) => number)) => {
        setZoomState(prev => {
            const nextZoom = typeof newZoom === 'function' ? newZoom(prev) : newZoom;
            return nextZoom;
        });
    }, []);

    // Memoize context value to prevent unnecessary re-renders of consumers
    const contextValue = useMemo(() => ({ zoom, setZoom }), [zoom, setZoom]);

    return (
        <ZoomContext.Provider value={contextValue}>
            {children}
        </ZoomContext.Provider>
    );
}

export const ZoomInputUI = memo(function ZoomInputUI({ onFitToShapes }: { onFitToShapes: () => void }) {
    const { zoom, setZoom } = useZoom();
    const [inputValue, setInputValue] = useState<string>('');
    const [sliderValue, setSliderValue] = useState<number>(1);

    // Sync slider with actual zoom when zoom changes
    useEffect(() => {
        setSliderValue(zoom);
    }, [zoom]);

    const handleSliderChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const newValue = parseFloat(e.currentTarget.value);
        // Update slider display immediately for responsive UI
        setSliderValue(newValue);
        // Update actual zoom in background
        setZoom(newValue);
    }, [setZoom]);

    const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
    }, []);

    const handleInputBlur = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
        const v = parseFloat(e.target.value);
        if (!isNaN(v)) setZoom(Math.max(0.001, Math.min(1000, v)));
        setInputValue('');
    }, [setZoom]);

    const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            (e.target as HTMLInputElement).blur();
        }
    }, []);

    return (
        <>
            <div className="vr" />

            <OverlayTrigger placement="top" overlay={<Tooltip>Zoom Out (0.1x - 10x)</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={() => setZoom(Math.max(0.1, zoom * 0.9))}>−</Button>
            </OverlayTrigger>
            <div className="zoom-slider-container">
                <input
                    type="range"
                    min="0.1"
                    max="10"
                    step="0.05"
                    value={sliderValue}
                    onChange={handleSliderChange}
                    className="zoom-slider"
                    title={`Zoom: ${sliderValue.toFixed(2)}x`}
                />
                <div className="zoom-slider-track" style={{
                    background: `linear-gradient(to right, #6c757d 0%, #6c757d ${((sliderValue - 0.1) / 9.9) * 100}%, #e9ecef ${((sliderValue - 0.1) / 9.9) * 100}%, #e9ecef 100%)`
                }} />
            </div>
            <OverlayTrigger placement="top" overlay={<Tooltip>Zoom In (0.1x - 10x)</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={() => setZoom(Math.min(10, zoom * 1.1))}>+</Button>
            </OverlayTrigger>
            <input
                type="number"
                value={inputValue || zoom.toFixed(2)}
                onChange={handleInputChange}
                onBlur={handleInputBlur}
                onKeyDown={handleInputKeyDown}
                className="form-control form-control-sm"
                style={{ width: '64px' }}
                step="any"
            />
            <OverlayTrigger placement="top" overlay={<Tooltip>Fit to Shapes</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={onFitToShapes}><FaExpand /></Button>
            </OverlayTrigger>
        </>
    );
});

import { createContext, useContext } from 'react';

export interface ZoomContextType {
    zoom: number;
    setZoom: (zoom: number | ((prev: number) => number)) => void;
}

export const ZoomContext = createContext<ZoomContextType | undefined>(undefined);

export function useZoom() {
    const context = useContext(ZoomContext);
    if (!context) throw new Error('useZoom must be used within ZoomProvider');
    return context;
}

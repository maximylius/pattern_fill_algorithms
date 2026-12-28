import { useCallback } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { computeImageSvgLayout, uid as imgUid, makeDetailMapParamState, makeDefaultDetailMapRanges } from './useImageLayers';
import { allExteriorPoints } from '../VectorShape/svg_shape';
import type { ImageLayerEntry, UnifiedLayer } from '../LayerList/useUnifiedLayers';

export interface UseImageLoadingArgs {
    activeImageLayer: ImageLayerEntry | null | undefined;
    uniLayers: UnifiedLayer[];
    setUniLayers: (fn: (layers: UnifiedLayer[]) => UnifiedLayer[]) => void;
    uniSetActive: (id: string) => void;
    imgPushAction: (action: { type: 'ADD'; layer: ImageLayerEntry }) => void;
    uniLoadFromImageEl: (img: HTMLImageElement, cx: number, cy: number, zoom: number, fileName?: string, layoutOverride?: { svgX: number; svgY: number; svgW: number; svgH: number }, targetLayerId?: string) => void;
}

/** Image-layer loading/creation -- extracted verbatim out of P_Shapes.tsx (ROADMAP.md's "continue
 *  the P_Shapes refactor" ask). `zoom`/`viewBoxCenter`/`shapesPerLayer` are read directly from
 *  `useEditorStore` here rather than threaded in as args, since they're already Zustand-backed --
 *  no reason to prop-drill state the store already makes globally readable. */
export function useImageLoading(args: UseImageLoadingArgs) {
    const { activeImageLayer, uniLayers, setUniLayers, uniSetActive, imgPushAction, uniLoadFromImageEl } = args;

    const addAnalysisImageLayer = useCallback((b64Image: string, name: string, matchSourceLayout: boolean) => {
        const { viewBoxCenter, zoom } = useEditorStore.getState();
        const srcLayout = (matchSourceLayout && activeImageLayer && activeImageLayer.svgW)
            ? { svgX: activeImageLayer.svgX, svgY: activeImageLayer.svgY, svgW: activeImageLayer.svgW, svgH: activeImageLayer.svgH }
            : null;
        const img = new Image();
        img.onload = () => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth; c.height = img.naturalHeight;
            c.getContext('2d')!.drawImage(img, 0, 0);
            const pixels = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
            const layout = srcLayout
                ?? computeImageSvgLayout(img.naturalWidth, img.naturalHeight, viewBoxCenter.x, viewBoxCenter.y, zoom);
            const newLayer: ImageLayerEntry = {
                kind: 'image', id: imgUid(), name, type: '1d',
                pixels, dataUrl: b64Image, ...layout,
                opacity: 0.8, rotation: 0, skewX: 0, skewY: 0, visible: true, collapsed: false,
                detailMapOverall: null,
                detailMapBlur: makeDetailMapParamState(),
                detailMapMinArea: makeDetailMapParamState(),
                detailMapSimplify: makeDetailMapParamState(),
                detailMapVisible: true, detailMapOpacity: 0.5,
                detailMapRanges: makeDefaultDetailMapRanges(),
            };
            setUniLayers(ls => [...ls, newLayer]);
            uniSetActive(newLayer.id);
            imgPushAction({ type: 'ADD', layer: newLayer });
        };
        img.src = b64Image;
    }, [activeImageLayer, setUniLayers, uniSetActive, imgPushAction]);

    const addColorScoreLayer = useCallback((b64Image: string) => addAnalysisImageLayer(b64Image, 'Color Score', true), [addAnalysisImageLayer]);
    const addCroppedTileLayer = useCallback((b64Image: string) => addAnalysisImageLayer(b64Image, 'Cropped Tile', false), [addAnalysisImageLayer]);
    // ROADMAP 50: "Pixel Extension / Edge Padding" -- same "lands as a new layer, not an in-place
    // mutation" convention as Cropped Tile/Color Score above (sidesteps having to recompute
    // svgX/svgY/svgW/svgH to keep the original content visually anchored after the image grows).
    const addEdgeExtendedLayer = useCallback((b64Image: string) => addAnalysisImageLayer(b64Image, 'Edge Extended', false), [addAnalysisImageLayer]);

    // Load image from URL into active image layer
    const imgLoadFromUrl = useCallback((url: string) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            const { viewBoxCenter, zoom } = useEditorStore.getState();
            uniLoadFromImageEl(img, viewBoxCenter.x, viewBoxCenter.y, zoom);
        };
        img.onerror = () => alert('Could not load image — check the URL and CORS headers.');
        img.src = url.trim();
    }, [uniLoadFromImageEl]);

    // Load image from a file/drag-drop <img> element -- covers the current shapes (lattice)
    // bounding box if shapes exist, otherwise falls back to the current viewport.
    const handleLoadImageFromEl = useCallback((img: HTMLImageElement, fileName?: string, targetLayerId?: string) => {
        const { viewBoxCenter, zoom, shapesPerLayer } = useEditorStore.getState();
        let layoutOverride: { svgX: number; svgY: number; svgW: number; svgH: number } | undefined;
        const allShapes = Object.values(shapesPerLayer).flatMap(d => Object.values(d));
        if (allShapes.length > 0) {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            allShapes.forEach(s => allExteriorPoints(s.shapeInstance.rings).forEach(([x, y]) => {
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
            }));
            if (minX !== Infinity) {
                const bW = maxX - minX, bH = maxY - minY;
                const scale = Math.max(bW / img.naturalWidth, bH / img.naturalHeight);
                const svgW = img.naturalWidth * scale, svgH = img.naturalHeight * scale;
                const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
                layoutOverride = { svgX: cx - svgW / 2, svgY: cy - svgH / 2, svgW, svgH };
            }
        }
        uniLoadFromImageEl(img, viewBoxCenter.x, viewBoxCenter.y, zoom, fileName, layoutOverride, targetLayerId);
    }, [uniLoadFromImageEl]);

    // Sets the viewbox so this image layer fills the canvas.
    const handleFitToLayer = useCallback((id: string) => {
        const layer = uniLayers.find(l => l.id === id);
        if (!layer || layer.kind !== 'image') return;
        const maxDim = Math.max(layer.svgW, layer.svgH, 1);
        const { setZoom, setViewBoxCenter } = useEditorStore.getState();
        setZoom(Math.min(9000 / maxDim, 10));
        setViewBoxCenter({ x: layer.svgX + layer.svgW / 2, y: layer.svgY + layer.svgH / 2 });
    }, [uniLayers]);

    return {
        addAnalysisImageLayer, addColorScoreLayer, addCroppedTileLayer, addEdgeExtendedLayer,
        imgLoadFromUrl, handleLoadImageFromEl, handleFitToLayer,
    };
}

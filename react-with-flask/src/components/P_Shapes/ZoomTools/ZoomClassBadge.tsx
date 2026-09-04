import { useEditorStore } from '../../../stores/editorStore';

const get_discrete_zoom_class = (zoom: number) => {
    if (zoom > 7) return 'zoom-1000';
    if (zoom > 5) return 'zoom-500';
    if (zoom > 3) return 'zoom-300';
    if (zoom > 2) return 'zoom-200';
    if (zoom > 1) return 'zoom-100';
    if (zoom > 0.5) return 'zoom-050';
    return 'zoom-025';
};

/** Purely cosmetic "current discrete zoom bucket" text badge shown in the canvas header --
 *  extracted out of `P_Shapes.tsx` (own store subscription) so this tiny label stays live without
 *  requiring `P_Shapes.tsx` itself to subscribe to `zoom` and re-render its whole tree on every
 *  zoom-joystick tick. Confirmed via grep that `get_discrete_zoom_class`'s output classnames
 *  aren't consumed by any CSS -- this is display text only, never used as a real className. */
export default function ZoomClassBadge() {
    const zoom = useEditorStore(s => s.zoom);
    return <small className="text-muted">{get_discrete_zoom_class(zoom)}</small>;
}

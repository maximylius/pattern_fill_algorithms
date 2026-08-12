import { useState } from 'react';
import type { RotCenterMode } from '../../../types';

export function useRotationCenter() {
    const [rotCenterMode, setRotCenterMode] = useState<RotCenterMode>('shape');
    const [customRotCenter, setCustomRotCenter] = useState<[number, number]>([0, 0]);
    const [pickingRotCenter, setPickingRotCenter] = useState(false);

    return {
        rotCenterMode,
        setRotCenterMode,
        customRotCenter,
        setCustomRotCenter,
        pickingRotCenter,
        setPickingRotCenter,
    };
}

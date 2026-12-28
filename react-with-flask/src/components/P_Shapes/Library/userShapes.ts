import { useLibraryStore, type LibraryItem } from '../../../stores/libraryStore';
import { setUserShapePresets, type ShapePreset, type ShapePresetParamValue } from '../SmartShape/shapePresets';
import { channelBoundParamNames, type LibraryShapePayload } from './libraryHelpers';

/** A shape saved to the library, as a preset of its generator: level 1 (what the user sees first) is its channel inputs, the parameters that
 *  are bound to a channel; everything else is locked until the user generalizes to the raw generator (the usual Generalize path). */
export function presetFromLibraryItem(item: LibraryItem<LibraryShapePayload>): ShapePreset {
    const payload = item.payload;
    return {
        id: `user:${item.id}`,
        label: item.name,
        baseGeneratorName: payload.generator,
        fixedParams: payload.args as Record<string, ShapePresetParamValue>,
        exposedParams: payload.exposedParams ?? channelBoundParamNames(payload.args),
        userItemId: item.id,
        channels: payload.channels,
        aliases: payload.keywords ?? [],
        tags: payload.tags?.length ? payload.tags : ['my shapes'],
    };
}

function sync(items: LibraryItem[]): void {
    setUserShapePresets(items.filter(i => i.kind === 'shape').map(i => presetFromLibraryItem(i as LibraryItem<LibraryShapePayload>)));
}

// Registered at import time, before any React subscriber: whoever re-renders on a library change already finds the presets up to date.
sync(useLibraryStore.getState().items);
useLibraryStore.subscribe(state => sync(state.items));

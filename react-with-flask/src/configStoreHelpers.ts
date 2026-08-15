// ---------------------------------------------------------------------------
// ConfigStore types, context, and label generation — split out of
// RandomizerConfigStore.tsx (not exported from there) so that file only
// exports the ConfigStoreProvider component, keeping Fast Refresh working
// for it. This is the highest-risk file in the Fast Refresh backlog since
// its Provider wraps the entire app (see App.tsx) — kept this split minimal
// and mechanical, no behavior changes.
// ---------------------------------------------------------------------------
import { createContext } from 'react';
import type { RandomizerValue, SeqItem } from './parameterHelpers';
import type { ReactiveValue } from './reactiveHelpers';
import type { CalculationValue } from './calcHelpers';

export type ConfigValue = RandomizerValue | ReactiveValue | SeqItem | CalculationValue;

export type SavedConfig = {
    id: string;
    label: string;
    value: ConfigValue;
};

export type ConfigStore = {
    configs: SavedConfig[];
    addConfig: (label: string, value: ConfigValue) => string;
    updateConfig: (id: string, value: ConfigValue) => void;
    subscribeToUpdate: (cb: (id: string, value: ConfigValue) => void) => () => void;
};

export const ConfigStoreContext = createContext<ConfigStore>({
    configs: [],
    addConfig: () => '',
    updateConfig: () => {},
    subscribeToUpdate: () => () => {},
});

export function generateConfigLabel(moduleName: string, fieldName: string | undefined, configs: SavedConfig[]): string {
    const base = fieldName ? `${moduleName} - ${fieldName}` : moduleName;
    const exactExists = configs.some(c => c.label === base);
    if (!exactExists) return base;
    const prefix = `${base} `;
    const usedLetters = new Set(
        configs
            .filter(c => c.label.startsWith(prefix))
            .map(c => c.label.slice(prefix.length))
            .filter(s => /^[A-Z]$/.test(s))
    );
    const letters = 'BCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (const letter of letters) {
        if (!usedLetters.has(letter)) return `${prefix}${letter}`;
    }
    return `${prefix}${configs.filter(c => c.label.startsWith(prefix)).length + 2}`;
}

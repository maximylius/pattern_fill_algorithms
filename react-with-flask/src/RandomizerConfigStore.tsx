import React, { useState, useRef, useCallback, useMemo } from 'react';
import type { RandomizerValue, SeqItem } from './ParameterRenderer';
import type { ReactiveValue } from './reactiveHelpers';
import type { CalculationValue } from './calcHelpers';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export const ConfigStoreContext = React.createContext<ConfigStore>({
    configs: [],
    addConfig: () => '',
    updateConfig: () => {},
    subscribeToUpdate: () => () => {},
});

// ---------------------------------------------------------------------------
// Label generation
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

export function ConfigStoreProvider({ children }: { children: React.ReactNode }) {
    const [configs, setConfigs] = useState<SavedConfig[]>([]);
    const listenersRef = useRef<Set<(id: string, value: ConfigValue) => void>>(new Set());

    const addConfig = useCallback((label: string, value: ConfigValue): string => {
        const id = `cfg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setConfigs(prev => [...prev, { id, label, value }]);
        return id;
    }, []);

    const updateConfig = useCallback((id: string, value: ConfigValue) => {
        setConfigs(prev => prev.map(c => c.id === id ? { ...c, value } : c));
        listenersRef.current.forEach(cb => cb(id, value));
    }, []);

    const subscribeToUpdate = useCallback(
        (cb: (id: string, value: ConfigValue) => void): (() => void) => {
            listenersRef.current.add(cb);
            return () => { listenersRef.current.delete(cb); };
        },
        []
    );

    const value = useMemo(
        () => ({ configs, addConfig, updateConfig, subscribeToUpdate }),
        [configs, addConfig, updateConfig, subscribeToUpdate]
    );

    return (
        <ConfigStoreContext.Provider value={value}>
            {children}
        </ConfigStoreContext.Provider>
    );
}

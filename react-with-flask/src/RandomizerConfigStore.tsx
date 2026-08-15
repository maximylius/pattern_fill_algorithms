import React, { useState, useRef, useCallback, useMemo } from 'react';
import { ConfigStoreContext, type ConfigValue, type SavedConfig } from './configStoreHelpers';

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

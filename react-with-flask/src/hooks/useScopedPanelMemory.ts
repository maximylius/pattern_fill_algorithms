import { useEffect, useRef } from 'react';

/** Remember something about scope X when leaving it; restore when X becomes active again.
 *  `onLeave` fires only on a real scopeKey change; a snapshot is stored only if it returns non-
 *  `undefined`. `onEnter` fires only if a snapshot is waiting, and the entry is deleted on
 *  consumption (no double-apply). Memory is session-only (ref) on purpose: restoring panel state
 *  after a reload would be surprising. Always-run side effects belong in a sibling `useEffect`. */
export function useScopedPanelMemory<ScopeKey extends string | number, Snapshot>(
    scopeKey: ScopeKey | null,
    onLeave: (leftScopeKey: ScopeKey) => Snapshot | undefined,
    onEnter: (enteredScopeKey: ScopeKey, snapshot: Snapshot) => void,
) {
    const memoryRef = useRef<Record<string, Snapshot>>({});
    const prevScopeKeyRef = useRef<ScopeKey | null>(scopeKey);
    useEffect(() => {
        const prevScopeKey = prevScopeKeyRef.current;
        prevScopeKeyRef.current = scopeKey;
        if (prevScopeKey === scopeKey) return;

        if (prevScopeKey !== null) {
            const snapshot = onLeave(prevScopeKey);
            if (snapshot !== undefined) memoryRef.current[String(prevScopeKey)] = snapshot;
        }
        if (scopeKey !== null) {
            const remembered = memoryRef.current[String(scopeKey)];
            if (remembered !== undefined) {
                delete memoryRef.current[String(scopeKey)];
                onEnter(scopeKey, remembered);
            }
        }
        // Re-runs only on a real scopeKey transition; onLeave/onEnter read live state via closure.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scopeKey]);
}

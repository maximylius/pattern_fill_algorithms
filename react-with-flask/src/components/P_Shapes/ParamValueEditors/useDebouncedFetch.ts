import { useCallback, useEffect, useRef } from 'react';

/**
 * Shared debounce + AbortController + cache + in-flight-dedup machinery for a live-preview fetch
 * (ROADMAP frontend code-quality backlog: "Debounced-preview logic hand-rolled independently 3x"
 * — `SmartShapeForm.tsx`, `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx` each reimplemented
 * this identically). Deliberately does NOT own request-building, response-parsing, or the
 * resulting side effects (auto-commit, realizations, suppress-after-run, ...) — those differ
 * meaningfully per caller and stay local; this hook only extracts the mechanical part that was
 * byte-for-byte identical across all three: debounce the trigger, cancel a stale in-flight
 * request when a new one starts, share one in-flight promise across duplicate triggers with the
 * same key, cache the last completed result by key, and clean up the timer/controller on unmount.
 */
export function useDebouncedFetch<T>() {
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const lastKeyRef = useRef<string | null>(null);
    const lastResultRef = useRef<T | null>(null);
    const inFlightRef = useRef<{ key: string; promise: Promise<T | null> } | null>(null);

    useEffect(() => () => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        abortRef.current?.abort();
    }, []);

    /**
     * Schedules `run` to fire after `delayMs` of no new calls (any earlier pending call is
     * cancelled, matching every original implementation's `clearTimeout` + reschedule). `run`
     * receives the resolved `{ key, fetcher }` pair machinery: it must call `getKeyAndFetcher()`
     * itself (not passed in up front) so the key/body reflect state as of when the debounce
     * timer actually fires, not when `trigger` was called -- this mirrors how all three
     * originals close over the latest args inside the `setTimeout` callback, not outside it.
     */
    const trigger = useCallback((
        getKeyAndFetcher: () => { key: string | null; fetch: (signal: AbortSignal) => Promise<T | null> } | null,
        options: {
            delayMs?: number;
            onStart?: () => void;
            onResult: (result: T | null) => void;
            onError?: (err: unknown) => void;
            onSettle?: () => void;
        },
    ) => {
        const { delayMs = 300, onStart, onResult, onError, onSettle } = options;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(async () => {
            const resolved = getKeyAndFetcher();
            if (!resolved) return;
            const { key, fetch } = resolved;

            // Cache hit: identical key to the last completed request.
            if (key && key === lastKeyRef.current) {
                onResult(lastResultRef.current);
                return;
            }

            // In-flight dedup: an identical request is already running -- await its promise
            // instead of starting a second one.
            if (key && inFlightRef.current?.key === key) {
                onStart?.();
                try {
                    onResult(await inFlightRef.current.promise);
                } catch (err) {
                    onError?.(err);
                } finally {
                    onSettle?.();
                }
                return;
            }

            // New request.
            abortRef.current?.abort();
            const ctrl = new AbortController();
            abortRef.current = ctrl;
            const promise = fetch(ctrl.signal);
            if (key) inFlightRef.current = { key, promise };
            onStart?.();
            try {
                const result = await promise;
                if (!ctrl.signal.aborted) {
                    if (key) {
                        lastKeyRef.current = key;
                        lastResultRef.current = result;
                        inFlightRef.current = null;
                    }
                    onResult(result);
                }
            } catch (err) {
                if (!ctrl.signal.aborted) onError?.(err);
            } finally {
                if (!ctrl.signal.aborted) onSettle?.();
            }
        }, delayMs);
    }, []);

    /** Clears the debounce timer and cached key/result (e.g. when the caller's own "nothing
     *  selected, don't fetch" guard fires) without waiting out the delay first. */
    const reset = useCallback(() => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        lastKeyRef.current = null;
        lastResultRef.current = null;
    }, []);

    return { trigger, reset, abortRef, lastKeyRef, lastResultRef };
}

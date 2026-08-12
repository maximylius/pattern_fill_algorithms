// Module-level cache: deduplicates in-flight GET requests and caches results.
// Multiple components calling cachedFetch for the same URL will share one network request.
const resultCache = new Map<string, unknown>();
const inFlight = new Map<string, Promise<unknown>>();

export function cachedFetch<T>(url: string): Promise<T> {
    if (resultCache.has(url)) return Promise.resolve(resultCache.get(url) as T);
    if (inFlight.has(url)) return inFlight.get(url) as Promise<T>;
    const promise = fetch(url)
        .then(r => r.json())
        .then((data: T) => {
            resultCache.set(url, data);
            inFlight.delete(url);
            return data;
        })
        .catch((err: unknown) => {
            inFlight.delete(url);
            throw err;
        });
    inFlight.set(url, promise);
    return promise;
}

/**
 * Lightweight round-trip timing for the handful of actions flagged as possibly slow
 * (roadmap "new" item — App sometimes gets slow/unresponsive). Not a general instrumentation
 * layer — just wraps fetch() for a few specific call sites and logs to the console.
 *
 * Backend routes wrapped with the matching `_log_perf` decorator (api.py) embed their own
 * server-side processing time as `_perf_ms` in the JSON response; when present, this splits
 * the total round-trip into server time vs. everything else (network + JSON
 * serialize/parse), which is exactly the split you need to tell "the algorithm is slow" from
 * "the response is just huge" or "the network is slow".
 */
export async function perfFetch(label: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const t0 = performance.now();
    const res = await fetch(input, init);
    const roundTripMs = performance.now() - t0;

    let serverMs: number | undefined;
    try {
        const data = await res.clone().json();
        if (data && typeof data._perf_ms === 'number') serverMs = data._perf_ms;
    } catch {
        // not JSON, or body already fully consumed elsewhere — round-trip time still logged below
    }

    const suffix = serverMs !== undefined
        ? `, server ${serverMs.toFixed(1)}ms, network+serialize ~${(roundTripMs - serverMs).toFixed(1)}ms`
        : '';
    console.log(`[perf] ${label}: round-trip ${roundTripMs.toFixed(1)}ms${suffix}`);

    return res;
}

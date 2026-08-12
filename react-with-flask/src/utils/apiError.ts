/**
 * Extract a readable error message from a failed (non-ok) fetch Response.
 * Flask routes normally catch exceptions and return JSON `{error, traceback}`
 * even on a 500 — only truly unhandled errors (outside any try/except) produce
 * an HTML page (Werkzeug's debug traceback or a plain error page). Try JSON
 * first, then fall back to scraping HTML, then to the raw body, and only to
 * a bare "HTTP {status}" if the body was empty.
 */
export async function extractApiErrorMessage(res: Response): Promise<string> {
    const text = await res.text();

    try {
        const data = JSON.parse(text);
        if (data && typeof data === 'object' && typeof data.error === 'string') {
            return data.traceback ? `${data.error}\n${data.traceback}` : data.error;
        }
    } catch {
        // not JSON — fall through
    }

    const preMatch = text.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
    if (preMatch) return preMatch[1].trim();

    const trimmed = text.trim();
    if (trimmed) return `HTTP ${res.status}: ${trimmed.slice(0, 2000)}`;

    return `HTTP ${res.status}`;
}

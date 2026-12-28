import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useEditorStore } from '../../../stores/editorStore';
import { DEFAULT_PROJECT_NAME, findProjectByName } from './projectNaming';

/** ROADMAP (direct ask: "update the url: it shall be ./project-name/page. and it open the
 *  project for which it has the url"): URLs are `/<project-name>/<page>` (page one of
 *  `PAGE_SLUGS`, defaulting to `shapes`) instead of the old bare `/<page>`. A bare `/<page>` or
 *  `/` URL (no recognizable project segment) still works and is treated as the default project
 *  (`DEFAULT_PROJECT_NAME`) -- keeps old bookmarks/links functional.
 *
 *  Two one-directional syncs, deliberately not a single bidirectional binding (that would risk a
 *  navigate<->open feedback loop):
 *  - URL -> app: when the URL's project segment names a DIFFERENT project than what's currently
 *    loaded, look it up by name (`findProjectByName`) and open it via the existing
 *    `fileMenuHandlers.onOpen` (same path the File menu's own "Open" list already uses -- this
 *    hook doesn't need its own copy of the open logic). Attempted at most once per distinct
 *    parsed name (`attemptedNameRef`) so an unresolvable name (typo, deleted project) doesn't
 *    refetch on every render.
 *  - app -> URL: whenever the CURRENT project name/page changes (a Save/Save As/New, or a page
 *    tab click) and the URL doesn't already reflect it, push a new URL (`replace: true` -- this is
 *    bookkeeping, not a new history entry) so the address bar and File-menu state agree. Only
 *    fires when the URL is actually stale, so it never fights the URL->app sync above. */

export const PAGE_SLUGS = ['shapes', 'stencil', '3d-editor', 'help'] as const;
export type PageSlug = typeof PAGE_SLUGS[number];

function isPageSlug(s: string): s is PageSlug {
    return (PAGE_SLUGS as readonly string[]).includes(s);
}

export function parseProjectUrl(pathname: string): { projectName: string; page: PageSlug } {
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) return { projectName: DEFAULT_PROJECT_NAME, page: 'shapes' };
    // Legacy/bare form: first segment IS a known page slug -- no project segment at all.
    if (isPageSlug(segments[0])) return { projectName: DEFAULT_PROJECT_NAME, page: segments[0] };
    const projectName = decodeURIComponent(segments[0]);
    const page = segments[1] && isPageSlug(segments[1]) ? segments[1] : 'shapes';
    return { projectName, page };
}

export function buildProjectUrl(projectName: string, page: PageSlug): string {
    return `/${encodeURIComponent(projectName)}/${page}`;
}

export function useProjectUrlSync() {
    const location = useLocation();
    const navigate = useNavigate();
    const currentProjectName = useEditorStore(s => s.currentProjectName);
    const fileMenuHandlers = useEditorStore(s => s.fileMenuHandlers);
    const attemptedNameRef = useRef<string | null>(null);
    // A page (re)load whose URL names a project: until that project has been looked up and opened, the app -> URL sync below must not write the default
    // project's name over the URL (it used to, on mount, so a reload always ended on "New Project").
    const initialOpenPendingRef = useRef(false);
    const firstRenderRef = useRef(true);

    const { projectName: urlProjectName, page } = parseProjectUrl(location.pathname);

    if (firstRenderRef.current) {
        firstRenderRef.current = false;
        initialOpenPendingRef.current = urlProjectName !== DEFAULT_PROJECT_NAME && urlProjectName !== currentProjectName;
    }

    // URL -> app.
    useEffect(() => {
        if (urlProjectName === currentProjectName) return;
        // The handlers register once the editor has mounted; wait for them instead of giving up on the name.
        if (!fileMenuHandlers) return;
        if (attemptedNameRef.current === urlProjectName) return;
        attemptedNameRef.current = urlProjectName;
        if (urlProjectName === DEFAULT_PROJECT_NAME) return; // nothing to open -- default in-memory state is already correct
        void (async () => {
            const found = await findProjectByName(urlProjectName);
            const handlers = useEditorStore.getState().fileMenuHandlers;
            const wasInitial = initialOpenPendingRef.current;
            initialOpenPendingRef.current = false;
            if (found && handlers) handlers.onOpen(found.id, { askVersion: false }); // the URL names the project: no version question until the user opens it themselves
            else if (wasInitial) navigate(buildProjectUrl(useEditorStore.getState().currentProjectName, page), { replace: true }); // no such project: the URL follows the app
        })();
    }, [urlProjectName, currentProjectName, fileMenuHandlers]);

    // app -> URL.
    useEffect(() => {
        if (initialOpenPendingRef.current) return;
        const wanted = buildProjectUrl(currentProjectName, page);
        if (location.pathname !== wanted) navigate(wanted, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `page`/`location.pathname` are derived from location itself each render; only re-navigate when the PROJECT NAME changes
    }, [currentProjectName]);

    return { page, buildProjectUrl: (p: PageSlug) => buildProjectUrl(currentProjectName, p) };
}

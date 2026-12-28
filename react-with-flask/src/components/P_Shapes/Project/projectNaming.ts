/** ROADMAP (direct ask: default project name "New Project", and reserve it so a save suggests
 *  "New Project (1)" if it's already taken): a tiny fetch-based name-uniqueness helper, used both
 *  by URL routing (resolving a `/project-name/page` URL to a real project id) and by the
 *  save/save-as/new flow in `useProjectPersistence.ts`. No caching -- project count is expected to
 *  stay small, and a stale cached listing could suggest a name that collides with a project saved
 *  moments ago in another tab. */

export const DEFAULT_PROJECT_NAME = 'New Project';

export interface ProjectListEntry {
    id: string;
    name: string;
}

export async function listProjects(): Promise<ProjectListEntry[]> {
    try {
        const res = await fetch('/api/projects');
        const data = await res.json();
        if (!res.ok || data.error) return [];
        return (data.projects ?? []).map((p: { id: string; name: string }) => ({ id: p.id, name: p.name }));
    } catch {
        return [];
    }
}

export async function findProjectByName(name: string): Promise<ProjectListEntry | null> {
    const projects = await listProjects();
    return projects.find(p => p.name === name) ?? null;
}

/** Returns `desiredName` unchanged if nothing else on the backend already has that name
 *  (`excludeProjectId` lets the CURRENT project keep its own name during a plain re-save);
 *  otherwise appends " (1)", " (2)", ... until it finds one that's free. */
export async function reserveUniqueProjectName(desiredName: string, excludeProjectId?: string): Promise<string> {
    const projects = await listProjects();
    const taken = new Set(projects.filter(p => p.id !== excludeProjectId).map(p => p.name));
    if (!taken.has(desiredName)) return desiredName;
    let n = 1;
    while (taken.has(`${desiredName} (${n})`)) n++;
    return `${desiredName} (${n})`;
}

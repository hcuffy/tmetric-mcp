import { tmetricRequestWithStatus } from './client.js';

/**
 * Resolve projects, tasks and tags by name so a model can say "Website Redesign"
 * instead of a numeric ID. Exact (case-insensitive) matches win, then fuzzy ones.
 * Several matches are never guessed between: the caller gets the candidates.
 */

export type LookupKind = 'project' | 'task' | 'tag';

interface NamedItem {
    id: number | null;
    name: string;
    client?: { name?: string | null } | null;
    project?: { id?: number; name?: string } | null;
}

export interface Resolved {
    kind: LookupKind;
    query: string;
    id: number;
    name: string;
    match: 'exact' | 'fuzzy';
    /** For tasks: the project the task belongs to. */
    projectId?: number;
}

function listPath(kind: LookupKind, accountId: number, projectId?: number): string {
    switch (kind) {
    case 'project':
        return `/accounts/${accountId}/timeentries/projects`;
    case 'tag':
        return `/accounts/${accountId}/timeentries/tags`;
    case 'task':
        // Fetch only the project's tasks when the project is known: the full task list can be large.
        return projectId !== undefined ? `/accounts/${accountId}/tasks?ProjectList=${projectId}` : `/accounts/${accountId}/tasks`;
    }
}

interface ItemList {
    items: NamedItem[];
    /** True when TMetric answered 206: only part of the list was returned (tasks stop at 500). */
    partial: boolean;
}

/** Lists older than this are fetched again, so renames and deletions in TMetric are picked up. */
const CACHE_TTL_MS = 5 * 60 * 1000;

/** Shared in-flight or settled list requests, keyed by request path. */
const cache = new Map<string, { list: Promise<ItemList>; fetchedAt: number }>();

/** Clear cached project, task and tag lists. Call after any write that adds, renames or removes one. */
export function clearLookupCache(): void {
    cache.clear();
}

function load(path: string, refresh: boolean): Promise<ItemList> {
    const cached = cache.get(path);
    if (cached && !refresh && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
        return cached.list;
    }
    const list = tmetricRequestWithStatus<NamedItem[] | undefined>('GET', path).then(function({ status, data }) {
        const items = (data ?? []).filter(item => typeof item.id === 'number' && typeof item.name === 'string');

        return { items, partial: status === 206 };
    });
    cache.set(path, { list, fetchedAt: Date.now() });
    list.catch(function() {
        if (cache.get(path)?.list === list) {
            cache.delete(path);
        }
    });

    return list;
}

function normalize(text: string): string {
    return text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

const MIN_FUZZY_LENGTH = 3;

function levenshtein(a: string, b: string): number {
    let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 1; i <= a.length; i++) {
        const current = [i];
        for (let j = 1; j <= b.length; j++) {
            current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        previous = current;
    }

    return previous[b.length];
}

function isFuzzyMatch(name: string, query: string): boolean {
    const normalizedName = normalize(name);
    const normalizedQuery = normalize(query);
    // Fuzzy matching on one or two characters would match almost anything.
    if (normalizedQuery.length < MIN_FUZZY_LENGTH) {
        return false;
    }
    if (normalizedName.includes(normalizedQuery)) {
        return true;
    }
    const nameWords = normalizedName.split(' ');
    const queryWords = normalizedQuery.split(' ');
    if (queryWords.every(word => nameWords.some(nameWord => nameWord.startsWith(word)))) {
        return true;
    }

    return levenshtein(normalizedName, normalizedQuery) <= Math.max(1, Math.floor(normalizedQuery.length / 6));
}

function findMatches(items: NamedItem[], query: string): { match: 'exact' | 'fuzzy'; items: NamedItem[] } {
    const wanted = query.trim().toLowerCase();
    const exact = items.filter(item => item.name.trim().toLowerCase() === wanted);
    if (exact.length > 0) {
        return { match: 'exact', items: exact };
    }

    return { match: 'fuzzy', items: items.filter(item => isFuzzyMatch(item.name, query)) };
}

function label(item: NamedItem): string {
    const context = item.client?.name ?? item.project?.name;

    return `${item.id} "${item.name}"${context ? ` (${context})` : ''}`;
}

const ID_FIELD: Record<LookupKind, string> = { project: 'projectId', task: 'taskId', tag: 'tag id' };

/**
 * Resolve one name to an ID. Tasks can be scoped to a project.
 * Throws, listing candidates, when the name matches nothing or more than one item.
 */
export async function resolveName(kind: LookupKind, accountId: number, query: string, scope: { projectId?: number } = {}): Promise<Resolved> {
    let found = { match: 'exact' as 'exact' | 'fuzzy', items: [] as NamedItem[] };
    let all: NamedItem[] = [];
    let partial = false;
    for (const refresh of [false, true]) {
        ({ items: all, partial } = await load(listPath(kind, accountId, scope.projectId), refresh));
        const inScope = kind === 'task' && scope.projectId !== undefined ?
            all.filter(item => item.project?.id === scope.projectId) :
            all;
        found = findMatches(inScope, query);
        if (found.items.length > 0) {
            break;
        }
    }

    if (partial && found.match === 'fuzzy') {
        // A better or exact match may be among the items TMetric did not return.
        throw new Error(
            `TMetric returned only part of the ${kind} list, so "${query}" cannot be looked up reliably. Nothing was written. ` +
            `${kind === 'task' ? 'Set the project as well, or pass the taskId.' : `Pass the ${ID_FIELD[kind]}.`}`
        );
    }
    if (found.items.length === 1) {
        const [item] = found.items;
        const resolved: Resolved = {
            kind, query, id: item.id as number, name: item.name, match: found.match
        };
        if (kind === 'task' && typeof item.project?.id === 'number') {
            resolved.projectId = item.project.id;
        }

        return resolved;
    }
    if (found.items.length > 1) {
        throw new Error(
            `${kind} "${query}" is ambiguous, so nothing was written. Candidates: ${found.items.slice(0, 10).map(label).join(', ')}. ` +
            `Retry with the exact name or the ${ID_FIELD[kind]}.`
        );
    }
    const scopeText = kind === 'task' && scope.projectId !== undefined ? ` in project ${scope.projectId}` : '';
    const known = all.slice(0, 10).map(label).join(', ');
    throw new Error(
        `No ${kind} named "${query}"${scopeText}, so nothing was written.${known ? ` Known ${kind}s include: ${known}.` : ''}`
    );
}

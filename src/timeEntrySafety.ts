import { z } from 'zod';
import { tmetricRequest } from './client.js';
import { resolveName, type Resolved } from './lookup.js';
import { normalizeTimestamp, nowInProfileTimeZone, TIMESTAMP_HELP } from './time.js';
import type { TMetricTimeEntry } from './types.js';

/**
 * TMetric silently overwrites entries that overlap a new one. The helpers here
 * resolve names to IDs, normalise timestamps and list what a write would overwrite,
 * so tools can report it or stop before writing.
 */

const RefSchema = z.object({ id:   z.number().int().optional().describe('ID'),
    name: z.string().optional().describe('Name, used when no id is given. Exact match first, then fuzzy. Ambiguous names are rejected.') });

export const TimeEntryInputSchema = z.object({
    startTime:  z.string().nullable().optional().describe(`Start time. null means now. ${TIMESTAMP_HELP}`),
    endTime:    z.string().nullable().optional().describe('End time. null means the timer is running. Same formats as startTime.'),
    project:    RefSchema.optional().describe('Project, as { id } or { name }'),
    task:       RefSchema.optional().describe('Task, as { id } or { name }. Names are looked up within the project when one is set.'),
    tags:       z.array(RefSchema).optional().describe('Tags, as [{ id }] or [{ name }]'),
    note:       z.string().optional().describe('Note for the entry'),
    isBillable: z.boolean().optional().describe('Mark as billable (billable projects only)'),
    isInvoiced: z.boolean().optional().describe('Mark as invoiced')
});

export type TimeEntryInput = z.infer<typeof TimeEntryInputSchema>;
type Ref = z.infer<typeof RefSchema>;

export interface TimeEntryBody {
    startTime?: string | null;
    endTime?: string | null;
    project?: { id: number };
    task?: { id: number };
    tags?: Array<{ id: number }>;
    note?: string;
    isBillable?: boolean;
    isInvoiced?: boolean;
}

export interface PreparedEntry {
    body: TimeEntryBody;
    /** Names that were looked up, so the response can show what they resolved to. */
    resolved: Resolved[];
}

async function resolveRef(
    kind: 'project' | 'task' | 'tag',
    accountId: number,
    ref: Ref,
    resolved: Resolved[],
    projectId?: number
): Promise<{ id: number; projectId?: number }> {
    if (ref.id !== undefined) {
        return { id: ref.id };
    }
    if (!ref.name?.trim()) {
        throw new Error(`Each ${kind} needs an id or a name.`);
    }
    const match = await resolveName(kind, accountId, ref.name, { projectId });
    resolved.push(match);

    return { id: match.id, projectId: match.projectId };
}

/** Normalise timestamps and resolve project, task and tag names to IDs. */
export async function prepareEntry(accountId: number, input: TimeEntryInput): Promise<PreparedEntry> {
    const resolved: Resolved[] = [];
    const body: TimeEntryBody = {};

    if ('startTime' in input) {
        body.startTime = await normalizeTimestamp(input.startTime, 'startTime');
    }
    if ('endTime' in input) {
        body.endTime = await normalizeTimestamp(input.endTime, 'endTime');
    }
    if (body.startTime && body.endTime && body.endTime <= body.startTime) {
        throw new Error(`endTime ${body.endTime} must be after startTime ${body.startTime}.`);
    }
    if (input.project) {
        body.project = { id: (await resolveRef('project', accountId, input.project, resolved)).id };
    }
    if (input.task) {
        const task = await resolveRef('task', accountId, input.task, resolved, body.project?.id);
        body.task = { id: task.id };
        // A task found by name brings its project, so the entry is not saved without one.
        if (!body.project && task.projectId !== undefined) {
            body.project = { id: task.projectId };
        }
    }
    if (input.tags) {
        body.tags = [];
        for (const tag of input.tags) {
            body.tags.push({ id: (await resolveRef('tag', accountId, tag, resolved)).id });
        }
    }
    for (const key of ['note', 'isBillable', 'isInvoiced'] as const) {
        if (input[key] !== undefined) {
            Object.assign(body, { [key]: input[key] });
        }
    }

    return { body, resolved };
}

export interface TimeRange {
    start: string;
    /** null when the entry is a running timer. */
    end: string | null;
}

/** Fill in "now" for a null start. A null end stays null (running). */
export async function concreteRange(startTime: string | null | undefined, endTime: string | null | undefined): Promise<TimeRange> {
    const start = startTime ?? await nowInProfileTimeZone();

    return { start, end: endTime ?? null };
}

export interface OverlapSummary {
    id: number;
    startTime: string | null;
    endTime: string | null;
    running: boolean;
    project?: string;
    task?: string;
    note?: string;
}

function summarize(entry: TMetricTimeEntry): OverlapSummary {
    const summary: OverlapSummary = { id: entry.id, startTime: entry.startTime, endTime: entry.endTime, running: entry.endTime === null };
    if (entry.project?.name) {
        summary.project = entry.project.name;
    }
    if (entry.task?.name) {
        summary.task = entry.task.name;
    }
    if (entry.note) {
        summary.note = entry.note;
    }

    return summary;
}

const FOREVER = '9999-12-31T23:59:59';

function key(timestamp: string): string {
    return timestamp.slice(0, 19);
}

/**
 * Whether an existing entry overlaps the range. A running range (end null) runs until now.
 * A timer starting now affects only what is running at this instant.
 */
function overlaps(range: TimeRange, entry: TMetricTimeEntry, now: string): boolean {
    if (!entry.startTime) {
        return false;
    }
    const start = key(entry.startTime);
    const end = entry.endTime ? key(entry.endTime) : FOREVER;
    const rangeEnd = range.end ?? now;
    if (range.start >= rangeEnd) {
        return start <= range.start && range.start < end;
    }

    return start < rangeEnd && range.start < end;
}

/** Existing entries of the user that a write over these ranges would overwrite or stop. */
export async function findOverlaps(
    accountId: number,
    userId: number | undefined,
    ranges: TimeRange[],
    excludeId?: number
): Promise<OverlapSummary[][]> {
    if (ranges.length === 0) {
        return [];
    }
    const now = ranges.some(range => range.end === null) ? await nowInProfileTimeZone() : '';
    const today = now.slice(0, 10);
    const starts = ranges.map(range => range.start.slice(0, 10));
    const ends = ranges.map(range => (range.end ?? today).slice(0, 10));
    const params = new URLSearchParams();
    if (userId !== undefined) {
        params.set('userId', String(userId));
    }
    // A running timer that started yesterday still overlaps today, so look one day back.
    const earliest = new Date(`${starts.sort()[0]}T00:00:00Z`);
    earliest.setUTCDate(earliest.getUTCDate() - 1);
    params.set('startDate', earliest.toISOString().slice(0, 10));
    params.set('endDate', ends.sort().at(-1) as string);
    const existing = await tmetricRequest<TMetricTimeEntry[] | undefined>('GET', `/accounts/${accountId}/timeentries?${params}`) ?? [];

    // A timer left running for days started before the queried range. The latest entry is the running timer, if any.
    if (userId === undefined || userId === 0) {
        const latest = await tmetricRequest<TMetricTimeEntry | null | undefined>('GET', `/accounts/${accountId}/timeentries/latest`);
        if (latest && latest.endTime === null && !existing.some(entry => entry.id === latest.id)) {
            existing.push(latest);
        }
    }

    return ranges.map(function(range) {
        return existing.filter(entry => entry.id !== excludeId && overlaps(range, entry, now || FOREVER)).map(summarize);
    });
}

/** Throw if any two ranges in a batch overlap each other, since the later one would overwrite the earlier. */
export function assertNoInternalOverlap(ranges: TimeRange[]): void {
    const sorted = ranges.map((range, index) => ({ ...range, index })).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < sorted.length; i++) {
        const previous = sorted[i - 1];
        const current = sorted[i];
        if (previous.end === null || current.start < previous.end) {
            throw new Error(
                `Entries ${previous.index} and ${current.index} in the batch overlap, so the later one would overwrite the earlier. ` +
                'Nothing was written. Fix the times and retry.'
            );
        }
    }
}

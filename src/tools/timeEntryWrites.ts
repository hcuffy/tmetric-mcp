import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { tmetricRequest, resolveAccountId } from '../client.js';
import {
    assertNoInternalOverlap, concreteRange, findOverlaps, prepareEntry, TimeEntryInputSchema, type PreparedEntry
} from '../timeEntrySafety.js';
import { normalizeTimestamp, nowInProfileTimeZone, TIMESTAMP_HELP } from '../time.js';
import type { TMetricTimeEntry } from '../types.js';
import {
    destructive, result, safe, write, userQuery
} from './utils.js';

const OVERLAP_NOTE =
    'TMetric overwrites existing entries that overlap the new one. This tool lists them first: ' +
    'with dryRun=true nothing is written and the response shows what would be overwritten; ' +
    'otherwise the response lists what was overwritten.';

const dryRunSchema = z.boolean().optional().describe('Check only: list overlapping entries and the request body, write nothing.');

function postEntry(accountId: number, userId: number | undefined, prepared: PreparedEntry): Promise<unknown> {
    return tmetricRequest<unknown>('POST', `/accounts/${accountId}/timeentries${userQuery(userId)}`, prepared.body);
}

/** Copy the fields of an existing entry into a request body, so a PUT keeps them. */
function bodyFromEntry(entry: TMetricTimeEntry): Record<string, unknown> {
    const body: Record<string, unknown> = { startTime: entry.startTime, endTime: entry.endTime };
    if (entry.project?.id !== undefined) {
        body.project = { id: entry.project.id };
    }
    if (entry.task) {
        body.task = entry.task;
    }
    if (entry.tags) {
        body.tags = entry.tags.map(tag => ({ id: tag.id }));
    }
    for (const key of ['note', 'isBillable', 'isInvoiced'] as const) {
        if (entry[key] !== undefined) {
            body[key] = entry[key];
        }
    }

    return body;
}

export function registerTimeEntryWriteTools(server: McpServer): void {
    server.registerTool(
        'tmetric_create_time_entry',
        { title: 'Create Time Entry',
            description:
        `Create a time entry. ${OVERLAP_NOTE} ` +
        'Project, task and tags accept { id } or { name }. Field is \'note\' not \'description\'.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID'),
                userId:    z.number().int().optional().describe('User ID (0 = current user)'),
                entry:     TimeEntryInputSchema.describe('Time entry data'),
                dryRun:    dryRunSchema },
            annotations: destructive(false) },
        function({ accountId: explicitAccountId, userId, entry, dryRun }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const prepared = await prepareEntry(accountId, entry);
                const range = await concreteRange(prepared.body.startTime, prepared.body.endTime);
                const [overlapping] = await findOverlaps(accountId, userId, [range]);

                if (dryRun) {
                    return result({ dryRun: true, wouldCreate: prepared.body, wouldOverwrite: overlapping, resolved: prepared.resolved });
                }
                const created = await postEntry(accountId, userId, prepared);

                return result({ created, overwritten: overlapping, resolved: prepared.resolved });
            });
        }
    );

    server.registerTool(
        'tmetric_create_time_entries',
        { title: 'Create Time Entries',
            description:
        `Create several time entries in one call. ${OVERLAP_NOTE} ` +
        'Entries in the batch must not overlap each other. Names are resolved for every entry before anything is written. ' +
        'Entries are created in order. If one fails, the response lists what was created and the error.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID'),
                userId:    z.number().int().optional().describe('User ID (0 = current user)'),
                entries:   z.array(TimeEntryInputSchema).min(1).max(100).describe('Time entries to create'),
                dryRun:    dryRunSchema },
            annotations: destructive(false) },
        function({ accountId: explicitAccountId, userId, entries, dryRun }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const prepared: PreparedEntry[] = [];
                for (const entry of entries) {
                    prepared.push(await prepareEntry(accountId, entry));
                }
                const ranges = [];
                for (const item of prepared) {
                    if (item.body.endTime === null || item.body.endTime === undefined) {
                        throw new Error('Every entry in a batch needs an endTime. Use tmetric_start_timer for a running timer.');
                    }
                    ranges.push(await concreteRange(item.body.startTime, item.body.endTime));
                }
                assertNoInternalOverlap(ranges);
                const overlapping = await findOverlaps(accountId, userId, ranges);

                if (dryRun) {
                    return result({ dryRun:  true,
                        entries: prepared.map((item, index) => ({ wouldCreate:    item.body,
                            wouldOverwrite: overlapping[index],
                            resolved:       item.resolved })) });
                }

                const created = [];
                for (const [index, item] of prepared.entries()) {
                    try {
                        created.push({ index, created: await postEntry(accountId, userId, item), overwritten: overlapping[index] });
                    } catch (err) {
                        const failed = { index, error: err instanceof Error ? err.message : String(err) };

                        return { ...result({ created, failed }), isError: true as const };
                    }
                }

                return result({ created });
            });
        }
    );

    server.registerTool(
        'tmetric_update_time_entry',
        { title: 'Update Time Entry',
            description:
        'Update an existing time entry by ID. Send every field you want to keep: omitted fields may be cleared. ' +
        'To change the time, pass both startTime and endTime. ' +
        'Changing the times overwrites other entries in the new range; use dryRun to list them first. ' +
        'Project, task and tags accept { id } or { name }.',
            inputSchema: {
                accountId:   z.number().int().optional().describe('TMetric account ID'),
                userId:      z.number().int().optional().describe('User ID (0 = current user)'),
                timeEntryId: z.number().int().describe('ID of the time entry to update'),
                entry:       TimeEntryInputSchema.describe('Updated time entry data'),
                dryRun:      dryRunSchema
            },
            annotations: destructive(true) },
        function({
            accountId: explicitAccountId, userId, timeEntryId, entry, dryRun
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                if ('startTime' in entry !== 'endTime' in entry) {
                    throw new Error(
                        'Pass both startTime and endTime when changing the time of an entry, so overlapping entries can be checked. ' +
                        'Nothing was changed.'
                    );
                }
                const prepared = await prepareEntry(accountId, entry);
                let overlapping: unknown[] = [];
                if (prepared.body.startTime) {
                    const range = await concreteRange(prepared.body.startTime, prepared.body.endTime);
                    [overlapping] = await findOverlaps(accountId, userId, [range], timeEntryId);
                }
                if (dryRun) {
                    return result({ dryRun: true, wouldSend: prepared.body, wouldOverwrite: overlapping, resolved: prepared.resolved });
                }
                const updated = await tmetricRequest<unknown>(
                    'PUT',
                    `/accounts/${accountId}/timeentries/${timeEntryId}${userQuery(userId)}`,
                    prepared.body
                );

                return result({ updated, overwritten: overlapping, resolved: prepared.resolved });
            });
        }
    );

    server.registerTool(
        'tmetric_start_timer',
        { title: 'Start Timer',
            description:
        'Start a timer (a time entry with endTime=null). Starts now unless startTime is given. ' +
        'A timer that is already running is stopped; a startTime in the past overwrites entries after it. ' +
        'The response lists affected entries; dryRun=true lists them without starting. ' +
        'Project, task and tags can be given by ID or by name.',
            inputSchema: {
                accountId:   z.number().int().optional().describe('TMetric account ID'),
                projectId:   z.number().int().optional().describe('Project ID to attach'),
                projectName: z.string().optional().describe('Project name to attach, used when projectId is not given'),
                taskId:      z.number().int().optional().describe('Task ID to attach'),
                taskName:    z.string().optional().describe('Task name to attach, used when taskId is not given'),
                note:        z.string().optional().describe('Note/description for the timer'),
                tags:        z.array(z.number().int()).optional().describe('Tag IDs to attach'),
                tagNames:    z.array(z.string()).optional().describe('Tag names to attach'),
                isBillable:  z.boolean().optional().describe('Mark as billable'),
                startTime:   z.string().optional().describe(`Optional start time. Omit to start now. ${TIMESTAMP_HELP}`),
                dryRun:      dryRunSchema
            },
            annotations: destructive(false) },
        function({
            accountId: explicitAccountId, projectId, projectName, taskId, taskName, note, tags, tagNames, isBillable, startTime, dryRun
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const prepared = await prepareEntry(accountId, {
                    startTime: startTime ?? null,
                    endTime:   null,
                    project:   projectId !== undefined || projectName ? { id: projectId, name: projectName } : undefined,
                    task:      taskId !== undefined || taskName ? { id: taskId, name: taskName } : undefined,
                    tags:      tags || tagNames ? [...(tags ?? []).map(id => ({ id })), ...(tagNames ?? []).map(name => ({ name }))] : undefined,
                    note,
                    isBillable
                });
                const range = await concreteRange(prepared.body.startTime, null);
                const [affected] = await findOverlaps(accountId, undefined, [range]);

                if (dryRun) {
                    return result({ dryRun: true, wouldStart: prepared.body, wouldAffect: affected, resolved: prepared.resolved });
                }
                const started = await postEntry(accountId, undefined, prepared);

                return result({ started, affected, resolved: prepared.resolved });
            });
        }
    );

    server.registerTool(
        'tmetric_stop_timer',
        { title: 'Stop Timer',
            description:
        'Stop the running timer by setting its endTime. Keeps the entry\'s project, task, tags and note. ' +
        'If timeEntryId is given it must be the running timer.',
            inputSchema: { accountId:   z.number().int().optional().describe('TMetric account ID'),
                timeEntryId: z.number().int().optional()
                    .describe('ID of the running time entry to stop. Resolved automatically from latest if omitted.'),
                endTime: z.string().optional().describe(`Stop time. Defaults to now in your TMetric profile timezone. ${TIMESTAMP_HELP}`) },
            annotations: write(false) },
        function({ accountId: explicitAccountId, timeEntryId, endTime }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const latest = await tmetricRequest<TMetricTimeEntry | null>(
                    'GET',
                    `/accounts/${accountId}/timeentries/latest`
                );
                if (!latest || latest.endTime !== null) {
                    return result({ success: false, message: 'No running timer found.' });
                }
                if (timeEntryId !== undefined && timeEntryId !== latest.id) {
                    throw new Error(`Time entry ${timeEntryId} is not the running timer (${latest.id}). Nothing was changed.`);
                }

                const stopTime = await normalizeTimestamp(endTime, 'endTime') ?? await nowInProfileTimeZone();
                if (latest.startTime && stopTime <= latest.startTime.slice(0, 19)) {
                    throw new Error(`endTime ${stopTime} is not after the timer's start ${latest.startTime}. Nothing was changed.`);
                }
                const data = await tmetricRequest<TMetricTimeEntry>(
                    'PUT',
                    `/accounts/${accountId}/timeentries/${latest.id}`,
                    { ...bodyFromEntry(latest), endTime: stopTime }
                );

                return result(data);
            });
        }
    );
}

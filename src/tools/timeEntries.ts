import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { tmetricRequest, resolveAccountId } from '../client.js';
import type { TMetricTimeEntry } from '../types.js';
import { dateSchema, normalizeTimestamp, TIMESTAMP_HELP } from '../time.js';
import { registerTimeEntryWriteTools } from './timeEntryWrites.js';
import {
    destructive, READ, result, safe, write
} from './utils.js';

function userQuery(userId: number | undefined): string {
    return userId !== undefined ? `?userId=${userId}` : '';
}

export function registerTimeEntryTools(server: McpServer): void {
    server.registerTool(
        'tmetric_get_time_entries',
        { title: 'Get Time Entries',
            description:
        'Get time entries for a date range. userId 0 = current user. Dates: YYYY-MM-DD.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID (resolved automatically if omitted)'),
                userId:    z.number().int().optional().describe('User ID (0 = current user)'),
                startDate: dateSchema.optional().describe('Start date YYYY-MM-DD (inclusive)'),
                endDate:   dateSchema.optional().describe('End date YYYY-MM-DD (inclusive)') },
            annotations: READ },
        function({ accountId: explicitAccountId, userId, startDate, endDate }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const params = new URLSearchParams();
                if (userId !== undefined) {
                    params.set('userId', String(userId));
                }
                if (startDate) {
                    params.set('startDate', startDate);
                }
                if (endDate) {
                    params.set('endDate', endDate);
                }
                const queryString = params.toString() ? `?${params}` : '';
                const data = await tmetricRequest<TMetricTimeEntry[]>('GET', `/accounts/${accountId}/timeentries${queryString}`);

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_delete_time_entry',
        { title:       'Delete Time Entry',
            description: 'Delete a time entry by ID.',
            inputSchema: { accountId:   z.number().int().optional().describe('TMetric account ID'),
                timeEntryId: z.number().int().describe('ID of the time entry to delete') },
            annotations: destructive(true) },
        function({ accountId: explicitAccountId, timeEntryId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                await tmetricRequest<void>(
                    'DELETE',
                    `/accounts/${accountId}/timeentries/${timeEntryId}`
                );

                return result({ success: true, timeEntryId });
            });
        }
    );

    server.registerTool(
        'tmetric_get_latest_time_entry',
        { title: 'Get Latest Time Entry',
            description:
        'Get the most recent time entry. An entry with endTime=null is the currently running timer.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID') },
            annotations: READ },
        function({ accountId: explicitAccountId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const data = await tmetricRequest<TMetricTimeEntry>(
                    'GET',
                    `/accounts/${accountId}/timeentries/latest`
                );

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_get_recent_time_entries',
        { title:       'Get Recent Time Entries',
            description: 'Get a list of recent time entries.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID') },
            annotations: READ },
        function({ accountId: explicitAccountId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const data = await tmetricRequest<TMetricTimeEntry[]>(
                    'GET',
                    `/accounts/${accountId}/timeentries/recent`
                );

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_get_trackable_projects',
        { title: 'Get Trackable Projects',
            description:
        'Get projects available for time tracking in this account. ' +
        'Use this to discover project IDs when creating time entries.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID') },
            annotations: READ },
        function({ accountId: explicitAccountId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const data = await tmetricRequest<unknown[]>(
                    'GET',
                    `/accounts/${accountId}/timeentries/projects`
                );

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_get_time_entry_tags',
        { title:       'Get Time Entry Tags',
            description: 'Get all tags available for time entries in this account.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID') },
            annotations: READ },
        function({ accountId: explicitAccountId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const data = await tmetricRequest<unknown[]>(
                    'GET',
                    `/accounts/${accountId}/timeentries/tags`
                );

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_add_break',
        { title: 'Add Break',
            description:
        'Add a break to the current timeline. Sending endTime=null is also a way to stop a running timer.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID'),
                endTime:   z.string().nullable().optional().describe(`End time of break, or null to stop the timer now. ${TIMESTAMP_HELP}`) },
            annotations: destructive(false) },
        function({ accountId: explicitAccountId, endTime }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const body = endTime !== undefined ? { endTime: await normalizeTimestamp(endTime, 'endTime') } : undefined;
                const data = await tmetricRequest<unknown>(
                    'POST',
                    `/accounts/${accountId}/timeentries/break`,
                    body
                );

                return result(data ?? { success: true });
            });
        }
    );

    server.registerTool(
        'tmetric_get_active_timer',
        { title: 'Get Active Timer',
            description:
        'Get the currently running timer. Returns the latest time entry; ' +
        'if its endTime is null, the timer is running. Returns null if no timer is active.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID') },
            annotations: READ },
        function({ accountId: explicitAccountId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const entry = await tmetricRequest<TMetricTimeEntry | null>(
                    'GET',
                    `/accounts/${accountId}/timeentries/latest`
                );
                if (!entry || entry.endTime !== null) {
                    return result({ running: false, timer: null });
                }

                return result({ running: true, timer: entry });
            });
        }
    );

    server.registerTool(
        'tmetric_bulk_update_time_entries',
        { title: 'Bulk Update Time Entries',
            description:
        'Apply the same change to several existing time entries: project, work type, tags, billable flag or note. ' +
        'Times are kept, so nothing is overwritten. Omitted fields stay unchanged. ' +
        'Adjacent entries that become identical are merged into one.',
            inputSchema: {
                accountId:    z.number().int().optional().describe('TMetric account ID'),
                userId:       z.number().int().optional().describe('User ID (0 = current user)'),
                timeEntryIds: z.array(z.number().int()).min(1).describe('IDs of the time entries to change'),
                projectId:    z.number().int().optional().describe('Project ID to set'),
                workTypeId:   z.number().int().optional().describe('Work type (tag) ID to set'),
                addTagIds:    z.array(z.number().int()).optional().describe('Tag IDs to add'),
                removeTagIds: z.array(z.number().int()).optional().describe('Tag IDs to remove'),
                isBillable:   z.boolean().optional().describe('Billable flag to set (billable projects only)'),
                note:         z.string().optional().describe('Note to set. An empty string clears the notes.')
            },
            annotations: write(true) },
        function({
            accountId: explicitAccountId, userId, timeEntryIds, projectId, workTypeId, addTagIds, removeTagIds, isBillable, note
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const body: Record<string, unknown> = { timeEntries: timeEntryIds };
                if (projectId !== undefined) {
                    body.projectId = { id: projectId };
                }
                if (workTypeId !== undefined) {
                    body.workType = { id: workTypeId };
                }
                if (addTagIds) {
                    body.addedTags = addTagIds.map(id => ({ id }));
                }
                if (removeTagIds) {
                    body.removedTags = removeTagIds.map(id => ({ id }));
                }
                if (isBillable !== undefined) {
                    body.isBillable = isBillable;
                }
                if (note !== undefined) {
                    body.note = note;
                }
                const data = await tmetricRequest<unknown>('POST', `/accounts/${accountId}/timeentries/bulk${userQuery(userId)}`, body);

                return result(data ?? { success: true, timeEntryIds });
            });
        }
    );

    server.registerTool(
        'tmetric_get_time_tracking_statuses',
        { title: 'Get Time Tracking Statuses',
            description:
        'Get what workspace members are tracking right now: active timer, workday start and finish, ' +
        'seconds worked today, timezone and time off.',
            inputSchema: { accountId: z.number().int().optional().describe('TMetric account ID'),
                teamId:    z.number().int().optional().describe('Only members of this team') },
            annotations: READ },
        function({ accountId: explicitAccountId, teamId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const query = teamId !== undefined ? `?teamId=${teamId}` : '';
                const data = await tmetricRequest<unknown[]>('GET', `/accounts/${accountId}/timeentries/statuses${query}`);

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_pin_recent_time_entry',
        { title: 'Pin Recent Time Entry',
            description:
        'Pin or unpin an item in the recent time entries list. The item is identified by its project, task, note and tags, ' +
        'as returned by tmetric_get_recent_time_entries.',
            inputSchema: {
                accountId:  z.number().int().optional().describe('TMetric account ID'),
                userId:     z.number().int().optional().describe('User ID (0 = current user)'),
                isPinned:   z.boolean().describe('true to pin, false to unpin'),
                projectId:  z.number().int().optional().describe('Project ID of the recent item'),
                taskId:     z.number().int().optional().describe('Task ID of the recent item'),
                note:       z.string().optional().describe('Note of the recent item'),
                tagIds:     z.array(z.number().int()).optional().describe('Tag IDs of the recent item'),
                isBillable: z.boolean().optional().describe('Billable flag of the recent item')
            },
            annotations: write(true) },
        function({
            accountId: explicitAccountId, userId, isPinned, projectId, taskId, note, tagIds, isBillable
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const body: Record<string, unknown> = { isPinned };
                if (projectId !== undefined) {
                    body.project = { id: projectId };
                }
                if (taskId !== undefined) {
                    body.task = { id: taskId };
                }
                if (note !== undefined) {
                    body.note = note;
                }
                if (tagIds) {
                    body.tags = tagIds.map(id => ({ id }));
                }
                if (isBillable !== undefined) {
                    body.isBillable = isBillable;
                }
                const data = await tmetricRequest<unknown>('PUT', `/accounts/${accountId}/timeentries/recent${userQuery(userId)}`, body);

                return result(data ?? { success: true, isPinned });
            });
        }
    );

    registerTimeEntryWriteTools(server);
}

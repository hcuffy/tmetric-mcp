import { describe, expect, it } from 'vitest';
import {
    ACCOUNT_ID, callTool, connect, mockApi, type MockRoute
} from './helpers.js';

interface ToolCase {
    tool: string;
    args?: Record<string, unknown>;
    method: string;
    path: string;
    response?: unknown;
    status?: number;
    expectBody?: unknown;
    expectQuery?: Record<string, string | string[]>;
    expectResult?: unknown;
    /** Routes for calls the tool makes before the main one, such as the overlap check. */
    before?: MockRoute[];
}

const acc = `/accounts/${ACCOUNT_ID}`;
const entry = { id: 5, startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', note: 'work' };
const running = {
    id: 6, startTime: '2026-01-05T11:00:00', endTime: null, project: { id: 9, name: 'Site' }, note: 'focus'
};
const noOverlaps: MockRoute = { method: 'GET', path: `${acc}/timeentries`, body: [] };
const noTimer: MockRoute = { method: 'GET', path: `${acc}/timeentries/latest`, body: null };
const utcProfile: MockRoute = { method: 'GET', path: '/user', body: { id: 1, timeZone: { id: 'UTC' } } };

/** One happy-path case per tool. The error test reuses each case with a 404 response. */
const CASES: ToolCase[] = [
    {
        tool:         'tmetric_get_accounts',
        method:       'GET',
        path:         '/user',
        response:     { id: 1, accounts: [{ id: ACCOUNT_ID, name: 'Acme' }] },
        expectResult: [{ id: ACCOUNT_ID, name: 'Acme' }]
    },
    {
        tool:         'tmetric_get_current_user',
        method:       'GET',
        path:         '/user',
        response:     { id: 1, name: 'Ada', email: 'ada@example.com' },
        expectResult: { id: 1, name: 'Ada', email: 'ada@example.com' }
    },
    { tool: 'tmetric_list_managed_teams', method: 'GET', path: `${acc}/teams/managed`, response: [{ id: 3, name: 'Core' }] },
    {
        tool:        'tmetric_get_time_entries',
        args:        { userId: 0, startDate: '2026-01-05', endDate: '2026-01-06' },
        method:      'GET',
        path:        `${acc}/timeentries`,
        response:    [entry],
        expectQuery: { userId: '0', startDate: '2026-01-05', endDate: '2026-01-06' }
    },
    {
        tool:         'tmetric_create_time_entry',
        args:         { entry: { startTime: entry.startTime, endTime: entry.endTime, note: 'work', project: { id: 9 } } },
        method:       'POST',
        path:         `${acc}/timeentries`,
        status:       201,
        response:     entry,
        before:       [noOverlaps, noTimer],
        expectBody:   { startTime: entry.startTime, endTime: entry.endTime, note: 'work', project: { id: 9 } },
        expectResult: { created: entry, overwritten: [], resolved: [] }
    },
    {
        tool:         'tmetric_create_time_entries',
        args:         { entries: [{ startTime: entry.startTime, endTime: entry.endTime, note: 'work' }] },
        method:       'POST',
        path:         `${acc}/timeentries`,
        status:       201,
        response:     entry,
        before:       [noOverlaps, noTimer],
        expectBody:   { startTime: entry.startTime, endTime: entry.endTime, note: 'work' },
        expectResult: { created: [{ index: 0, created: entry, overwritten: [] }] }
    },
    {
        tool:         'tmetric_update_time_entry',
        args:         { timeEntryId: 5, entry: { note: 'edited' } },
        method:       'PUT',
        path:         `${acc}/timeentries/5`,
        response:     { ...entry, note: 'edited' },
        expectBody:   { note: 'edited' },
        expectResult: { updated: { ...entry, note: 'edited' }, overwritten: [], resolved: [] }
    },
    {
        tool:         'tmetric_delete_time_entry',
        args:         { timeEntryId: 5 },
        method:       'DELETE',
        path:         `${acc}/timeentries/5`,
        status:       204,
        expectResult: { success: true, timeEntryId: 5 }
    },
    { tool: 'tmetric_get_latest_time_entry', method: 'GET', path: `${acc}/timeentries/latest`, response: entry },
    { tool: 'tmetric_get_recent_time_entries', method: 'GET', path: `${acc}/timeentries/recent`, response: [{ note: 'work' }] },
    { tool: 'tmetric_get_trackable_projects', method: 'GET', path: `${acc}/timeentries/projects`, response: [{ id: 9, name: 'Site' }] },
    { tool: 'tmetric_get_time_entry_tags', method: 'GET', path: `${acc}/timeentries/tags`, response: [{ id: 2, name: 'dev' }] },
    {
        tool:         'tmetric_add_break',
        args:         { endTime: null },
        method:       'POST',
        path:         `${acc}/timeentries/break`,
        status:       204,
        expectBody:   { endTime: null },
        expectResult: { success: true }
    },
    {
        tool:         'tmetric_get_active_timer',
        method:       'GET',
        path:         `${acc}/timeentries/latest`,
        response:     running,
        expectResult: { running: true, timer: running }
    },
    {
        tool: 'tmetric_start_timer',
        args: {
            projectId: 9, taskId: 4, note: 'focus', tags: [2], isBillable: true
        },
        method:     'POST',
        path:       `${acc}/timeentries`,
        status:     201,
        response:   running,
        before:     [utcProfile, noOverlaps, noTimer],
        expectBody: {
            startTime: null, endTime: null, project: { id: 9 }, task: { id: 4 }, tags: [{ id: 2 }], note: 'focus', isBillable: true
        },
        expectResult: { started: running, affected: [], resolved: [] }
    },
    {
        tool:       'tmetric_stop_timer',
        args:       { timeEntryId: 6, endTime: '2026-01-05T12:00:00' },
        method:     'PUT',
        path:       `${acc}/timeentries/6`,
        response:   { ...running, endTime: '2026-01-05T12:00:00' },
        before:     [{ method: 'GET', path: `${acc}/timeentries/latest`, body: running }],
        expectBody: { startTime: running.startTime, endTime: '2026-01-05T12:00:00', project: { id: 9 }, note: 'focus' }
    },
    {
        tool: 'tmetric_bulk_update_time_entries',
        args: {
            userId: 0, timeEntryIds: [5, 6], projectId: 9, addTagIds: [2], note: ''
        },
        method:       'POST',
        path:         `${acc}/timeentries/bulk`,
        status:       204,
        expectBody:   { timeEntries: [5, 6], projectId: { id: 9 }, addedTags: [{ id: 2 }], note: '' },
        expectQuery:  { userId: '0' },
        expectResult: { success: true, timeEntryIds: [5, 6] }
    },
    {
        tool:        'tmetric_get_time_tracking_statuses',
        args:        { teamId: 3 },
        method:      'GET',
        path:        `${acc}/timeentries/statuses`,
        response:    [{ user: { id: 1 }, totalSeconds: 3600 }],
        expectQuery: { teamId: '3' }
    },
    {
        tool:         'tmetric_pin_recent_time_entry',
        args:         { isPinned: true, projectId: 9, note: 'work' },
        method:       'PUT',
        path:         `${acc}/timeentries/recent`,
        status:       204,
        expectBody:   { isPinned: true, project: { id: 9 }, note: 'work' },
        expectResult: { success: true, isPinned: true }
    },
    { tool: 'tmetric_list_tasks', method: 'GET', path: `${acc}/tasks`, response: [{ id: 4, name: 'Login page' }] },
    {
        tool: 'tmetric_get_task', args: { taskId: 4 }, method: 'GET', path: `${acc}/tasks/4`, response: { id: 4, name: 'Login page' }
    },
    {
        tool:       'tmetric_create_task',
        args:       { name: 'Login page', projectId: 9, description: 'Build it' },
        method:     'POST',
        path:       `${acc}/tasks`,
        status:     201,
        response:   { id: 4, name: 'Login page' },
        expectBody: { name: 'Login page', projectId: 9, description: 'Build it' }
    },
    {
        tool:       'tmetric_update_task',
        args:       { taskId: 4, name: 'Login', isCompleted: true },
        method:     'PUT',
        path:       `${acc}/tasks/4`,
        response:   { id: 4, name: 'Login' },
        expectBody: { name: 'Login', isCompleted: true }
    },
    {
        tool:       'tmetric_patch_task',
        args:       { taskId: 4, isCompleted: true },
        method:     'PATCH',
        path:       `${acc}/tasks/4`,
        response:   { id: 4, isCompleted: true },
        expectBody: { isCompleted: true }
    },
    {
        tool:         'tmetric_delete_task',
        args:         { taskId: 4 },
        method:       'DELETE',
        path:         `${acc}/tasks/4`,
        status:       204,
        expectResult: { success: true, taskId: 4 }
    },
    { tool: 'tmetric_list_projects', method: 'GET', path: `${acc}/projects`, response: [{ id: 9, name: 'Site' }] },
    {
        tool:        'tmetric_get_project_details',
        args:        { projectId: 9, includeCosts: true, date: '2026-01-05' },
        method:      'GET',
        path:        `${acc}/projects/9/details`,
        response:    { id: 9, name: 'Site', currency: 'EUR' },
        expectQuery: { includeCosts: 'true', date: '2026-01-05' }
    },
    {
        tool:        'tmetric_get_project_managers',
        args:        { includeArchived: true },
        method:      'GET',
        path:        `${acc}/projects/managers`,
        response:    [{ id: 1, name: 'Ada' }],
        expectQuery: { includeArchived: 'true' }
    },
    {
        tool:        'tmetric_get_project_related_entities',
        args:        { projectIds: [9, 10] },
        method:      'GET',
        path:        `${acc}/projects/relatedEntities`,
        response:    [{ projectId: 9, relatedEntities: {} }],
        expectQuery: { projectId: ['9', '10'] }
    },
    {
        tool:       'tmetric_create_project',
        args:       { name: 'Site', clientName: 'Acme', isBillable: true },
        method:     'POST',
        path:       `${acc}/projects`,
        status:     201,
        response:   { id: 9, name: 'Site' },
        expectBody: { name: 'Site', client: { name: 'Acme' }, isBillable: true }
    },
    {
        tool:       'tmetric_patch_project',
        args:       { projectId: 9, budgetSize: 40, clientId: null },
        method:     'PATCH',
        path:       `${acc}/projects/9`,
        response:   { id: 9, budgetSize: 40 },
        expectBody: { budgetSize: 40, client: null }
    },
    {
        tool:       'tmetric_bulk_update_projects',
        args:       { projectIds: [9, 10], status: 'archived' },
        method:     'POST',
        path:       `${acc}/projects/bulk`,
        response:   [{ id: 9 }, { id: 10 }],
        expectBody: { projects: [9, 10], update: { status: 'archived' } }
    },
    {
        tool: 'tmetric_copy_project', args: { projectId: 9 }, method: 'POST', path: `${acc}/projects/9/copy`, response: { id: 20, name: 'Site' }
    },
    {
        tool:         'tmetric_delete_project',
        args:         { projectId: 9, confirm: true },
        method:       'DELETE',
        path:         `${acc}/projects/9`,
        status:       204,
        before:       [{ method: 'GET', path: `${acc}/projects/relatedEntities`, body: [{ projectId: 9, relatedEntities: {} }] }],
        expectResult: { deleted: true, projectId: 9, related: ['No related data.'], relatedEntities: {} }
    },
    {
        tool: 'tmetric_get_projects_report',
        args: {
            userId: [0, 7], projectId: [9], includeDone: true, startDate: '2026-01-01', endDate: '2026-01-31'
        },
        method:      'GET',
        path:        `${acc}/reports/projects`,
        response:    [{ projectId: 9, totalTime: 3600 }],
        expectQuery: {
            userId: ['0', '7'], projectId: ['9'], includeDone: 'true', startDate: '2026-01-01', endDate: '2026-01-31'
        }
    },
    {
        tool:        'tmetric_get_profitability_report',
        args:        { startDate: '2026-01-01', endDate: '2026-01-31' },
        method:      'GET',
        path:        `${acc}/reports/profitability`,
        response:    { total: 1 },
        expectQuery: { startDate: '2026-01-01', endDate: '2026-01-31' }
    }
];

/** Tools that take no accountId argument. */
const NO_ACCOUNT_ARG = new Set(['tmetric_get_accounts', 'tmetric_get_current_user']);

function argsFor(testCase: ToolCase): Record<string, unknown> {
    const args = { ...testCase.args };
    if (!NO_ACCOUNT_ARG.has(testCase.tool)) {
        args.accountId = ACCOUNT_ID;
    }

    return args;
}

describe('tool coverage', function() {
    it('has a test case for every registered tool', async function() {
        const client = await connect();
        const { tools } = await client.listTools();
        const tested = new Set(CASES.map(testCase => testCase.tool));
        const untested = tools.map(tool => tool.name).filter(name => !tested.has(name));

        expect(untested).toEqual([]);
    });
});

describe.each(CASES)('$tool', function(testCase) {
    it('calls the API and returns its data', async function() {
        const calls = mockApi([
            ...testCase.before ?? [],
            { method: testCase.method, path: testCase.path, status: testCase.status, body: testCase.response }
        ]);
        const client = await connect();

        const response = await callTool(client, testCase.tool, argsFor(testCase));

        expect(response.isError).toBe(false);
        const call = calls.find(recorded => recorded.method === testCase.method && recorded.path === testCase.path);
        expect(call).toBeDefined();
        expect(call?.headers.get('Authorization')).toBe('Bearer test-token');
        if (testCase.expectBody !== undefined) {
            expect(call?.body).toEqual(testCase.expectBody);
        }
        for (const [key, value] of Object.entries(testCase.expectQuery ?? {})) {
            expect(call?.query.getAll(key)).toEqual(Array.isArray(value) ? value : [value]);
        }
        expect(response.json()).toEqual(testCase.expectResult ?? testCase.response);
    });

    it('reports API errors', async function() {
        mockApi([
            ...testCase.before ?? [],
            { method: testCase.method, path: testCase.path, status: 404, body: { statusCode: 404, message: 'Not found' } }
        ]);
        const client = await connect();

        const response = await callTool(client, testCase.tool, argsFor(testCase));

        expect(response.isError).toBe(true);
        expect(response.text).toContain('404');
    });
});

import { describe, expect, it, vi } from 'vitest';
import {
    ACCOUNT_ID, callTool, connect, mockApi, type MockRoute, type RecordedCall
} from './helpers.js';

const acc = `/accounts/${ACCOUNT_ID}`;
const posts = (calls: RecordedCall[]) => calls.filter(call => call.method === 'POST');

const existing = [
    {
        id: 1, startTime: '2026-01-05T09:30:00', endTime: '2026-01-05T10:30:00', project: { id: 9, name: 'Site' }, note: 'calls'
    },
    { id: 2, startTime: '2026-01-05T10:30:00', endTime: '2026-01-05T11:00:00' },
    { id: 3, startTime: '2026-01-04T09:00:00', endTime: '2026-01-04T17:00:00' }
];
const entriesRoute = (body: unknown[] = existing): MockRoute => ({ method: 'GET', path: `${acc}/timeentries`, body });
const noTimer: MockRoute = { method: 'GET', path: `${acc}/timeentries/latest`, body: null };
const created: MockRoute = { method: 'POST', path: `${acc}/timeentries`, status: 201, body: { id: 50 } };

function create(entry: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    return { accountId: ACCOUNT_ID, entry, ...extra };
}

describe('overlap safety on create', function() {
    it('dry run lists overlapping entries and writes nothing', async function() {
        const calls = mockApi([entriesRoute(), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00' }, { dryRun: true }));

        expect(response.isError).toBe(false);
        expect(response.json()).toMatchObject({ dryRun:         true,
            wouldCreate:    { startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00' },
            wouldOverwrite: [{
                id: 1, startTime: '2026-01-05T09:30:00', project: 'Site', note: 'calls', running: false
            }] });
        expect(posts(calls)).toHaveLength(0);
    });

    it('lists what was overwritten after writing', async function() {
        const calls = mockApi([entriesRoute(), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T10:00:00', endTime: '2026-01-05T10:45:00' }));

        expect(posts(calls)).toHaveLength(1);
        expect(response.json<{ overwritten: Array<{ id: number }> }>().overwritten.map(entry => entry.id)).toEqual([1, 2]);
    });

    it('does not count adjacent entries as overlapping', async function() {
        mockApi([entriesRoute(), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T11:00:00', endTime: '2026-01-05T12:00:00' }));

        expect(response.json<{ overwritten: unknown[] }>().overwritten).toEqual([]);
    });

    it('queries from the day before the start, to catch a timer left running overnight', async function() {
        const calls = mockApi([entriesRoute([]), noTimer, created]);
        const client = await connect();

        await callTool(client, 'tmetric_create_time_entry', create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-06T01:00:00' }));

        expect(calls[0].query.get('startDate')).toBe('2026-01-04');
        expect(calls[0].query.get('endDate')).toBe('2026-01-06');
    });

    it('counts a running timer as overlapping', async function() {
        mockApi([entriesRoute([{ id: 7, startTime: '2026-01-05T08:00:00', endTime: null }]), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00' }, { dryRun: true }));

        expect(response.json()).toMatchObject({ wouldOverwrite: [{ id: 7, running: true }] });
    });

    it('rejects an end before the start', async function() {
        const calls = mockApi([]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T10:00:00', endTime: '2026-01-05T09:00:00' }));

        expect(response.isError).toBe(true);
        expect(response.text).toContain('must be after startTime');
        expect(calls).toHaveLength(0);
    });
});

describe('overlap safety on timers and updates', function() {
    it('start_timer reports the running timer it stops', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'UTC');
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-05T12:00:00Z'));
        const calls = mockApi([entriesRoute([{ id: 7, startTime: '2026-01-05T08:00:00', endTime: null }]), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_start_timer', { accountId: ACCOUNT_ID, note: 'next' });

        expect(response.json()).toMatchObject({ started: { id: 50 }, affected: [{ id: 7, running: true }] });
        expect(posts(calls)[0].body).toEqual({ startTime: null, endTime: null, note: 'next' });
    });

    it('start_timer dry run starts nothing', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'UTC');
        const calls = mockApi([entriesRoute([]), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_start_timer', { accountId: ACCOUNT_ID, dryRun: true });

        expect(response.json()).toMatchObject({ dryRun: true, wouldStart: { startTime: null, endTime: null }, wouldAffect: [] });
        expect(posts(calls)).toHaveLength(0);
    });

    it('update ignores the entry being updated', async function() {
        mockApi([entriesRoute(), noTimer, { method: 'PUT', path: `${acc}/timeentries/1`, body: { id: 1 } }]);
        const client = await connect();

        const entry = { startTime: '2026-01-05T09:30:00', endTime: '2026-01-05T10:45:00' };

        const response = await callTool(client, 'tmetric_update_time_entry', { accountId: ACCOUNT_ID, timeEntryId: 1, entry });

        expect(response.json<{ overwritten: Array<{ id: number }> }>().overwritten.map(entry => entry.id)).toEqual([2]);
    });

    it('update refuses to change only one of startTime and endTime', async function() {
        const calls = mockApi([]);
        const client = await connect();

        const entry = { endTime: '2026-01-05T12:00:00' };

        const response = await callTool(client, 'tmetric_update_time_entry', { accountId: ACCOUNT_ID, timeEntryId: 1, entry });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('Pass both startTime and endTime');
        expect(calls).toHaveLength(0);
    });

    it('stop_timer refuses an entry that is not the running timer', async function() {
        const latest = { id: 7, startTime: '2026-01-05T08:00:00', endTime: null };
        const calls = mockApi([{ method: 'GET', path: `${acc}/timeentries/latest`, body: latest }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_stop_timer', { accountId: ACCOUNT_ID, timeEntryId: 3, endTime: '2026-01-05T09:00:00' });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('not the running timer');
        expect(calls.filter(call => call.method === 'PUT')).toHaveLength(0);
    });
});

describe('tmetric_create_time_entries', function() {
    const batch = [
        { startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00' },
        { startTime: '2026-01-05T13:00:00', endTime: '2026-01-05T14:00:00' }
    ];

    it('dry run lists overlaps per entry and writes nothing', async function() {
        const calls = mockApi([entriesRoute(), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entries', { accountId: ACCOUNT_ID, entries: batch, dryRun: true });

        const { entries } = response.json<{ entries: Array<{ wouldOverwrite: Array<{ id: number }> }> }>();
        expect(entries.map(entry => entry.wouldOverwrite.map(overlap => overlap.id))).toEqual([[1], []]);
        expect(posts(calls)).toHaveLength(0);
    });

    it('creates every entry and lists what each overwrote', async function() {
        const calls = mockApi([entriesRoute(), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entries', { accountId: ACCOUNT_ID, entries: batch });

        expect(posts(calls).map(call => call.body)).toEqual(batch);
        expect(response.json()).toMatchObject({ created: [{ index: 0, overwritten: [{ id: 1 }] }, { index: 1, overwritten: [] }] });
    });

    it('rejects a batch whose entries overlap each other', async function() {
        const calls = mockApi([entriesRoute(), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entries', { accountId: ACCOUNT_ID,
            entries:   [batch[0], { startTime: '2026-01-05T09:30:00', endTime: '2026-01-05T09:45:00' }] });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('Entries 0 and 1 in the batch overlap');
        expect(calls).toHaveLength(0);
    });

    it('requires an end time for every entry', async function() {
        mockApi([]);
        const client = await connect();

        const entries = [{ startTime: '2026-01-05T09:00:00' }];

        const response = await callTool(client, 'tmetric_create_time_entries', { accountId: ACCOUNT_ID, entries });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('needs an endTime');
    });

    it('reports what was created when a later entry fails', async function() {
        mockApi([entriesRoute([]), noTimer, { ...created, once: true }, { method: 'POST', path: `${acc}/timeentries`, status: 400 }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entries', { accountId: ACCOUNT_ID, entries: batch });

        expect(response.isError).toBe(true);
        expect(response.json()).toMatchObject({ created: [{ index: 0, created: { id: 50 } }], failed: { index: 1 } });
    });
});

describe('name lookup', function() {
    const projects: MockRoute = { method: 'GET',
        path:   `${acc}/timeentries/projects`,
        body:   [
            { id: 9, name: 'Website Redesign', client: { name: 'Acme' } },
            { id: 10, name: 'Web App', client: { name: 'Beta' } },
            { id: 11, name: 'Site' },
            { id: 12, name: 'Site Audit' }
        ] };
    const tasks: MockRoute = { method: 'GET',
        path:   `${acc}/tasks`,
        body:   [
            { id: 40, name: 'Review', project: { id: 9, name: 'Website Redesign' } },
            { id: 41, name: 'Review', project: { id: 10, name: 'Web App' } }
        ] };
    const tags: MockRoute = { method: 'GET', path: `${acc}/timeentries/tags`, body: [{ id: 2, name: 'Development' }, { id: 3, name: 'Meetings' }] };
    const times = { startTime: '2026-01-05T12:00:00', endTime: '2026-01-05T13:00:00' };

    async function createWith(entry: Record<string, unknown>, extraRoutes: MockRoute[] = []) {
        const calls = mockApi([projects, tasks, tags, entriesRoute([]), noTimer, created, ...extraRoutes]);
        const client = await connect();
        const response = await callTool(client, 'tmetric_create_time_entry', create({ ...times, ...entry }));

        return { calls, response };
    }

    it('resolves an exact name, ignoring case', async function() {
        const { calls, response } = await createWith({ project: { name: 'website redesign' } });

        expect(posts(calls)[0].body).toMatchObject({ project: { id: 9 } });
        expect(response.json()).toMatchObject({ resolved: [{ kind: 'project', query: 'website redesign', id: 9, match: 'exact' }] });
    });

    it('prefers an exact match over fuzzy ones', async function() {
        const { calls } = await createWith({ project: { name: 'Site' } });

        expect(posts(calls)[0].body).toMatchObject({ project: { id: 11 } });
    });

    it.each([['Websit Redesign'], ['redesign'], ['web redes']])('resolves the fuzzy name %s', async function(name) {
        const { calls, response } = await createWith({ project: { name } });

        expect(posts(calls)[0].body).toMatchObject({ project: { id: 9 } });
        expect(response.json()).toMatchObject({ resolved: [{ match: 'fuzzy', name: 'Website Redesign' }] });
    });

    it('returns candidates instead of writing when a name is ambiguous', async function() {
        const { calls, response } = await createWith({ project: { name: 'web' } });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('ambiguous, so nothing was written');
        expect(response.text).toContain('9 "Website Redesign" (Acme)');
        expect(response.text).toContain('10 "Web App" (Beta)');
        expect(posts(calls)).toHaveLength(0);
    });

    it('refreshes the list once before reporting an unknown name', async function() {
        const { calls, response } = await createWith({ project: { name: 'Mobile' } });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('No project named "Mobile"');
        expect(calls.filter(call => call.path === `${acc}/timeentries/projects`)).toHaveLength(2);
        expect(posts(calls)).toHaveLength(0);
    });

    it('caches lists for the session', async function() {
        const calls = mockApi([projects, entriesRoute([]), noTimer, created]);
        const client = await connect();

        await callTool(client, 'tmetric_create_time_entry', create({ ...times, project: { name: 'Site' } }));
        await callTool(client, 'tmetric_create_time_entry', create({ ...times, project: { name: 'Site Audit' } }));

        expect(calls.filter(call => call.path === `${acc}/timeentries/projects`)).toHaveLength(1);
    });

    it('looks up task names within the chosen project', async function() {
        const { calls } = await createWith({ project: { id: 10 }, task: { name: 'review' } });

        expect(posts(calls)[0].body).toMatchObject({ project: { id: 10 }, task: { id: 41 } });
        expect(calls.find(call => call.path === `${acc}/tasks`)?.query.get('ProjectList')).toBe('10');
    });

    it('does not fuzzy-match names shorter than 3 characters', async function() {
        const { calls, response } = await createWith({ project: { name: 'au' } });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('No project named "au"');
        expect(posts(calls)).toHaveLength(0);
    });

    it('shares one list request between concurrent lookups', async function() {
        const calls = mockApi([projects, entriesRoute([]), noTimer, created]);
        const client = await connect();
        const args = create({ ...times, project: { name: 'Site' } }, { dryRun: true });

        await Promise.all([callTool(client, 'tmetric_create_time_entry', args), callTool(client, 'tmetric_create_time_entry', args)]);

        expect(calls.filter(call => call.path === `${acc}/timeentries/projects`)).toHaveLength(1);
    });

    it('treats a task name in several projects as ambiguous when no project is set', async function() {
        const { response } = await createWith({ task: { name: 'Review' } });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('task "Review" is ambiguous');
    });

    it('resolves tag names', async function() {
        const { calls } = await createWith({ tags: [{ name: 'meetings' }, { id: 2 }] });

        expect(posts(calls)[0].body).toMatchObject({ tags: [{ id: 3 }, { id: 2 }] });
    });

    it('start_timer accepts project and tag names', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'UTC');
        const calls = mockApi([projects, tags, entriesRoute([]), noTimer, created]);
        const client = await connect();

        await callTool(client, 'tmetric_start_timer', { accountId: ACCOUNT_ID, projectName: 'Web App', tagNames: ['Development'] });

        expect(posts(calls)[0].body).toMatchObject({ project: { id: 10 }, tags: [{ id: 2 }] });
    });
});

describe('review fixes', function() {
    it('finds a timer left running for days via the latest entry', async function() {
        const stale = { id: 70, startTime: '2026-01-02T17:00:00', endTime: null };
        mockApi([entriesRoute([]), { method: 'GET', path: `${acc}/timeentries/latest`, body: stale }, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00' }, { dryRun: true }));

        expect(response.json()).toMatchObject({ wouldOverwrite: [{ id: 70, running: true }] });
    });

    it('a timer starting now does not affect entries later today', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'UTC');
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-05T12:00:00Z'));
        mockApi([entriesRoute([{ id: 80, startTime: '2026-01-05T14:00:00', endTime: '2026-01-05T15:00:00' }]), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_start_timer', { accountId: ACCOUNT_ID, dryRun: true });

        expect(response.json()).toMatchObject({ wouldAffect: [] });
    });

    it('a timer started in the past affects entries up to now, not after', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'UTC');
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-05T12:00:00Z'));
        const entries = [
            { id: 81, startTime: '2026-01-05T10:00:00', endTime: '2026-01-05T11:00:00' },
            { id: 82, startTime: '2026-01-05T14:00:00', endTime: '2026-01-05T15:00:00' }
        ];
        mockApi([entriesRoute(entries), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_start_timer', { accountId: ACCOUNT_ID, startTime: '2026-01-05T09:00:00', dryRun: true });

        expect(response.json<{ wouldAffect: Array<{ id: number }> }>().wouldAffect.map(entry => entry.id)).toEqual([81]);
    });

    it('fills in the project of a task found by name', async function() {
        const tasks: MockRoute = { method: 'GET', path: `${acc}/tasks`, body: [{ id: 40, name: 'Review', project: { id: 9, name: 'Site' } }] };
        const calls = mockApi([tasks, entriesRoute([]), noTimer, created]);
        const client = await connect();

        const entry = { startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', task: { name: 'Review' } };

        await callTool(client, 'tmetric_create_time_entry', create(entry));

        expect(posts(calls)[0].body).toMatchObject({ task: { id: 40 }, project: { id: 9 } });
    });

    it('refuses a fuzzy task match from a truncated (206) task list', async function() {
        const truncated: MockRoute = { method: 'GET', path: `${acc}/tasks`, status: 206, body: [{ id: 40, name: 'Deploy staging' }] };
        const calls = mockApi([truncated, entriesRoute([]), noTimer, created]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_create_time_entry',
            create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', task: { name: 'Deploy' } }));

        expect(response.isError).toBe(true);
        expect(response.text).toContain('only part of the task list');
        expect(posts(calls)).toHaveLength(0);
    });

    it('accepts an exact task match from a truncated task list', async function() {
        const truncated: MockRoute = { method: 'GET', path: `${acc}/tasks`, status: 206, body: [{ id: 40, name: 'Deploy' }] };
        const calls = mockApi([truncated, entriesRoute([]), noTimer, created]);
        const client = await connect();

        const entry = { startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', task: { name: 'deploy' } };

        await callTool(client, 'tmetric_create_time_entry', create(entry));

        expect(posts(calls)[0].body).toMatchObject({ task: { id: 40 } });
    });

    it('fetches name lists again after 5 minutes', async function() {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-05T12:00:00Z'));
        const projects: MockRoute = { method: 'GET', path: `${acc}/timeentries/projects`, body: [{ id: 9, name: 'Site' }] };
        const calls = mockApi([projects, entriesRoute([]), noTimer, created]);
        const client = await connect();
        const args = create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', project: { name: 'Site' } }, { dryRun: true });

        await callTool(client, 'tmetric_create_time_entry', args);
        vi.setSystemTime(new Date('2026-01-05T12:06:00Z'));
        await callTool(client, 'tmetric_create_time_entry', args);

        expect(calls.filter(call => call.path === `${acc}/timeentries/projects`)).toHaveLength(2);
    });

    it('task writes clear cached names', async function() {
        const tasks: MockRoute = { method: 'GET', path: `${acc}/tasks`, body: [{ id: 40, name: 'Review', project: { id: 9 } }] };
        const calls = mockApi([tasks, entriesRoute([]), noTimer, created, { method: 'PATCH', path: `${acc}/tasks/40`, body: { id: 40 } }]);
        const client = await connect();
        const args = create({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', task: { name: 'Review' } }, { dryRun: true });

        await callTool(client, 'tmetric_create_time_entry', args);
        await callTool(client, 'tmetric_patch_task', { accountId: ACCOUNT_ID, taskId: 40, name: 'Review' });
        await callTool(client, 'tmetric_create_time_entry', args);

        expect(calls.filter(call => call.path === `${acc}/tasks`)).toHaveLength(2);
    });
});

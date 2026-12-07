import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it, vi } from 'vitest';
import { createServer } from '../src/server.js';
import {
    ACCOUNT_ID, callTool, connect, mockApi, type RecordedCall
} from './helpers.js';

const acc = `/accounts/${ACCOUNT_ID}`;
const noOverlaps = { method: 'GET', path: `${acc}/timeentries`, body: [] };
const noTimer = { method: 'GET', path: `${acc}/timeentries/latest`, body: null };

function posted(calls: RecordedCall[]): unknown {
    return calls.find(call => call.method === 'POST')?.body;
}

describe('read-only mode', function() {
    it('lists only read-only tools when TMETRIC_READ_ONLY=1', async function() {
        vi.stubEnv('TMETRIC_READ_ONLY', '1');
        const client = await connect();

        const { tools } = await client.listTools();

        expect(tools.length).toBeGreaterThan(0);
        expect(tools.every(tool => tool.annotations?.readOnlyHint === true)).toBe(true);
        const names = tools.map(tool => tool.name);
        expect(names.some(name => /create|update|patch|delete|start|stop|break/.test(name))).toBe(false);
    });

    it('lists write tools by default', async function() {
        const client = await connect();

        const { tools } = await client.listTools();

        expect(tools.some(tool => tool.annotations?.readOnlyHint === false)).toBe(true);
    });

    it('rejects calls to hidden write tools', async function() {
        const calls = mockApi([]);
        const client = await connect({ readOnly: true });

        const response = await callTool(client, 'tmetric_delete_task', { accountId: ACCOUNT_ID, taskId: 4 });

        expect(response.isError).toBe(true);
        expect(calls).toHaveLength(0);
    });
});

describe('tool annotations', function() {
    it('every tool declares readOnlyHint, and every write tool declares destructiveHint', async function() {
        const client = await connect({ readOnly: false });
        const { tools } = await client.listTools();

        for (const tool of tools) {
            expect(typeof tool.annotations?.readOnlyHint, tool.name).toBe('boolean');
            if (!tool.annotations?.readOnlyHint) {
                expect(typeof tool.annotations?.destructiveHint, tool.name).toBe('boolean');
            }
        }
    });

    it('marks deletes and overwrites as destructive', async function() {
        const client = await connect({ readOnly: false });
        const { tools } = await client.listTools();
        const destructive = tools.filter(tool => tool.annotations?.destructiveHint).map(tool => tool.name);

        expect(destructive).toEqual(expect.arrayContaining([
            'tmetric_delete_task', 'tmetric_delete_time_entry', 'tmetric_create_time_entry', 'tmetric_start_timer',
            'tmetric_add_break', 'tmetric_bulk_update_time_entries'
        ]));
    });

    it('refuses to register a tool without annotations', function() {
        function register(server: McpServer): void {
            server.registerTool('tmetric_bad', { description: 'no hints' }, () => ({ content: [] }));
        }

        expect(() => createServer({ groups: [{ name: 'Bad', register }] })).toThrow('must set annotations.readOnlyHint');
    });
});

describe('HTTP errors', function() {
    it('retries 429 and then succeeds', async function() {
        const calls = mockApi([
            {
                method: 'GET', path: `${acc}/projects`, status: 429, once: true, headers: { 'Retry-After': '1' }
            },
            { method: 'GET', path: `${acc}/projects`, status: 429, once: true },
            { method: 'GET', path: `${acc}/projects`, body: [{ id: 9 }] }
        ]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(response.isError).toBe(false);
        expect(response.json()).toEqual([{ id: 9 }]);
        expect(calls).toHaveLength(3);
    });

    it('reports 429 clearly when retries run out', async function() {
        const calls = mockApi([{ method: 'GET', path: `${acc}/projects`, status: 429 }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('throttled by TMetric (429) and still failed after 3 retries');
        expect(calls).toHaveLength(4);
    });

    it('explains how to get a new token on 401', async function() {
        mockApi([{ method: 'GET', path: `${acc}/projects`, status: 401 }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(response.text).toContain('valid for 1 year');
        expect(response.text).toContain('Get new API token');
        expect(response.text).toContain('TMETRIC_API_TOKEN');
    });

    it.each([
        [400, 'rejected as invalid (400)'],
        [403, 'was denied (403)'],
        [404, 'found nothing (404)']
    ])('gives a clear message for %i', async function(status, expected) {
        mockApi([{ method: 'GET', path: `${acc}/projects`, status, body: { statusCode: status, message: 'Server detail' } }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(response.text).toContain(expected);
        expect(response.text).toContain('TMetric says: Server detail.');
    });

    it('does not retry other errors', async function() {
        const calls = mockApi([{ method: 'GET', path: `${acc}/projects`, status: 500 }]);
        const client = await connect();

        await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(calls).toHaveLength(1);
    });
});

describe('TMETRIC_ACCOUNT_ID', function() {
    it('is used when no accountId argument is passed', async function() {
        vi.stubEnv('TMETRIC_ACCOUNT_ID', '2002');
        const calls = mockApi([{ method: 'GET', path: '/accounts/2002/projects', body: [] }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects');

        expect(response.isError).toBe(false);
        expect(calls.map(call => call.path)).toEqual(['/accounts/2002/projects']);
    });

    it('loses to an explicit accountId argument', async function() {
        vi.stubEnv('TMETRIC_ACCOUNT_ID', '2002');
        const calls = mockApi([{ method: 'GET', path: `${acc}/projects`, body: [] }]);
        const client = await connect();

        await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(calls.map(call => call.path)).toEqual([`${acc}/projects`]);
    });

    it('must be numeric', async function() {
        vi.stubEnv('TMETRIC_ACCOUNT_ID', 'acme');
        const { validateConfig } = await import('../src/config.js');

        expect(validateConfig).toThrow('TMETRIC_ACCOUNT_ID must be a numeric workspace ID');
    });
});

describe('timezone handling', function() {
    const user = { id: 1, timeZone: { id: 'America/New_York' } };

    function createEntry(startTime: string, endTime: string) {
        return { accountId: ACCOUNT_ID, entry: { startTime, endTime } };
    }

    it('sends wall-clock timestamps unchanged without looking up the timezone', async function() {
        const calls = mockApi([noOverlaps, noTimer, { method: 'POST', path: `${acc}/timeentries`, body: { id: 1 } }]);
        const client = await connect();

        await callTool(client, 'tmetric_create_time_entry', createEntry('2026-01-05T09:00:00', '2026-01-05T10:30'));

        expect(calls.some(call => call.path === '/user')).toBe(false);
        expect(posted(calls)).toEqual({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:30:00' });
    });

    it('converts timestamps with an offset to the profile timezone', async function() {
        const calls = mockApi([
            { method: 'GET', path: '/user', body: user },
            noOverlaps, noTimer,
            { method: 'POST', path: `${acc}/timeentries`, body: { id: 1 } }
        ]);
        const client = await connect();

        await callTool(client, 'tmetric_create_time_entry', createEntry('2026-01-05T14:00:00Z', '2026-07-05T16:00:00+02:00'));

        // New York is UTC-5 in January and UTC-4 in July.
        expect(posted(calls)).toEqual({ startTime: '2026-01-05T09:00:00', endTime: '2026-07-05T10:00:00' });
    });

    it('uses TMETRIC_TIMEZONE over the profile', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'Europe/Berlin');
        const calls = mockApi([noOverlaps, noTimer, { method: 'POST', path: `${acc}/timeentries`, body: { id: 1 } }]);
        const client = await connect();

        await callTool(client, 'tmetric_create_time_entry', createEntry('2026-01-05T08:00:00Z', '2026-01-05T09:00:00Z'));

        expect(posted(calls)).toEqual({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00' });
    });

    it.each(['2026-01-05 09:00', '09:00', '2026-01-05', 'tomorrow 9am', '2026-02-30T10:00:00'])(
        'rejects %s without writing anything',
        async function(startTime) {
            const calls = mockApi([]);
            const client = await connect();

            const response = await callTool(client, 'tmetric_create_time_entry', createEntry(startTime, '2026-01-05T10:00:00'));

            expect(response.isError).toBe(true);
            expect(response.text).toContain('YYYY-MM-DDTHH:mm:ss');
            expect(calls.filter(call => call.method !== 'GET')).toHaveLength(0);
        }
    );

    it('stops a timer at the current time in the profile timezone', async function() {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-01-05T17:15:00Z'));
        const calls = mockApi([
            { method: 'GET', path: '/user', body: user },
            { method: 'GET', path: `${acc}/timeentries/latest`, body: { id: 6, startTime: '2026-01-05T08:00:00', endTime: null } },
            { method: 'PUT', path: `${acc}/timeentries/6`, body: { id: 6 } }
        ]);
        const client = await connect();

        await callTool(client, 'tmetric_stop_timer', { accountId: ACCOUNT_ID, timeEntryId: 6 });

        expect(calls.at(-1)?.body).toEqual({ startTime: '2026-01-05T08:00:00', endTime: '2026-01-05T12:15:00' });
    });

    it('rejects dates that are not YYYY-MM-DD', async function() {
        const calls = mockApi([]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_get_time_entries', { accountId: ACCOUNT_ID, startDate: '05/01/2026' });

        expect(response.isError).toBe(true);
        expect(calls).toHaveLength(0);
    });

    it('rejects an invalid TMETRIC_TIMEZONE', async function() {
        vi.stubEnv('TMETRIC_TIMEZONE', 'Mars/Olympus');
        const { validateConfig } = await import('../src/config.js');

        expect(validateConfig).toThrow('TMETRIC_TIMEZONE must be an IANA timezone name');
    });
});

describe('request robustness', function() {
    it('reports a timeout clearly', async function() {
        vi.stubGlobal('fetch', vi.fn(function() {
            return Promise.reject(new DOMException('The operation timed out.', 'TimeoutError'));
        }));
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(response.isError).toBe(true);
        expect(response.text).toContain('timed out after 30 seconds');
    });

    it('passes an abort signal to every request', async function() {
        const calls = mockApi([{ method: 'GET', path: `${acc}/projects`, body: [] }]);
        const fetchMock = vi.mocked(fetch);
        const client = await connect();

        await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(calls).toHaveLength(1);
        expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it('truncates long non-JSON error bodies', async function() {
        mockApi([{ method: 'GET', path: `${acc}/projects`, status: 502, body: `<html>${'x'.repeat(5000)}</html>` }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects', { accountId: ACCOUNT_ID });

        expect(response.text.length).toBeLessThan(700);
        expect(response.text).toContain('…');
    });

    it('fetches GET /user once for both the account and the timezone', async function() {
        const calls = mockApi([
            { method: 'GET', path: '/user', body: { id: 1, activeAccountId: ACCOUNT_ID, timeZone: { id: 'UTC' } } },
            { method: 'GET', path: `${acc}/timeentries/latest`, body: { id: 6, startTime: '2026-01-05T08:00:00', endTime: null } },
            { method: 'PUT', path: `${acc}/timeentries/6`, body: { id: 6 } }
        ]);
        const client = await connect();

        await callTool(client, 'tmetric_stop_timer');

        expect(calls.filter(call => call.path === '/user')).toHaveLength(1);
    });
});

import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_ID, callTool, connect, mockApi } from './helpers.js';

const acc = `/accounts/${ACCOUNT_ID}`;

describe('accountId resolution', function() {
    it('uses activeAccountId from GET /user and caches it', async function() {
        const calls = mockApi([
            { method: 'GET', path: '/user', body: { id: 1, activeAccountId: ACCOUNT_ID } },
            { method: 'GET', path: `${acc}/projects`, body: [] }
        ]);
        const client = await connect();

        await callTool(client, 'tmetric_list_projects');
        await callTool(client, 'tmetric_list_projects');

        expect(calls.filter(call => call.path === '/user')).toHaveLength(1);
        expect(calls.filter(call => call.path === `${acc}/projects`)).toHaveLength(2);
    });

    it('asks for an explicit accountId when the user has several accounts', async function() {
        mockApi([{ method: 'GET', path: '/user', body: { id: 1, accounts: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }] } }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_list_projects');

        expect(response.isError).toBe(true);
        expect(response.text).toContain('Multiple TMetric accounts found: 1 (A), 2 (B)');
    });
});

describe('timer wrappers', function() {
    it('reports no running timer when the latest entry has ended', async function() {
        mockApi([{ method: 'GET', path: `${acc}/timeentries/latest`, body: { id: 5, endTime: '2026-01-05T10:00:00' } }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_get_active_timer', { accountId: ACCOUNT_ID });

        expect(response.json()).toEqual({ running: false, timer: null });
    });

    it('stop_timer resolves the running entry from latest', async function() {
        const calls = mockApi([
            { method: 'GET', path: `${acc}/timeentries/latest`, body: { id: 6, startTime: '2026-01-05T11:00:00', endTime: null } },
            { method: 'PUT', path: `${acc}/timeentries/6`, body: { id: 6 } }
        ]);
        const client = await connect();

        await callTool(client, 'tmetric_stop_timer', { accountId: ACCOUNT_ID, endTime: '2026-01-05T12:00:00' });

        expect(calls.at(-1)).toMatchObject({ method: 'PUT',
            path:   `${acc}/timeentries/6`,
            body:   { startTime: '2026-01-05T11:00:00', endTime: '2026-01-05T12:00:00' } });
    });

    it('stop_timer does nothing when no timer is running', async function() {
        const calls = mockApi([{ method: 'GET', path: `${acc}/timeentries/latest`, body: { id: 5, endTime: '2026-01-05T10:00:00' } }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_stop_timer', { accountId: ACCOUNT_ID });

        expect(response.json()).toEqual({ success: false, message: 'No running timer found.' });
        expect(calls.every(call => call.method === 'GET')).toBe(true);
    });
});

describe('startup', function() {
    it('fails clearly when TMETRIC_API_TOKEN is missing', async function() {
        const { validateTokenAtStartup } = await import('../src/client.js');
        vi.stubEnv('TMETRIC_API_TOKEN', undefined);

        expect(validateTokenAtStartup).toThrow('TMETRIC_API_TOKEN is not set');
    });
});

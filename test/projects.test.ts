import { describe, expect, it } from 'vitest';
import { ACCOUNT_ID, callTool, connect, mockApi } from './helpers.js';

const acc = `/accounts/${ACCOUNT_ID}`;
const none = { relationStatus: 'none', deleteBehavior: 'delete' };

function relatedRoute(relatedEntities: Record<string, unknown>) {
    return { method: 'GET', path: `${acc}/projects/relatedEntities`, body: [{ projectId: 9, relatedEntities }] };
}

const deleteRoute = { method: 'DELETE', path: `${acc}/projects/9`, status: 204 };

describe('tmetric_delete_project', function() {
    it('previews related data and deletes nothing without confirm', async function() {
        const calls = mockApi([
            relatedRoute({ timeEntries:   { relationStatus: 'active', deleteBehavior: 'delete' },
                internalTasks: { relationStatus: 'inactive', deleteBehavior: 'detach' },
                expenses:      none }),
            deleteRoute
        ]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_delete_project', { accountId: ACCOUNT_ID, projectId: 9 });

        expect(response.json()).toMatchObject({ deleted: false,
            related: ['timeEntries (active): will be deleted', 'internalTasks (inactive): will be detached from the project'],
            message: 'Nothing was deleted. Call again with confirm=true to delete.' });
        expect(calls.some(call => call.method === 'DELETE')).toBe(false);
        expect(calls[0].query.getAll('projectId')).toEqual(['9']);
    });

    it('warns when related data blocks the deletion', async function() {
        mockApi([relatedRoute({ timesheets: { relationStatus: 'active', deleteBehavior: 'restrict' } })]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_delete_project', { accountId: ACCOUNT_ID, projectId: 9 });

        expect(response.json()).toMatchObject({ message: 'Nothing was deleted. TMetric will refuse the deletion while these exist: timesheets.' });
    });

    it('deletes with confirm and reports what was related', async function() {
        const calls = mockApi([relatedRoute({ timeEntries: { relationStatus: 'active', deleteBehavior: 'delete' } }), deleteRoute]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_delete_project', { accountId: ACCOUNT_ID, projectId: 9, confirm: true });

        expect(response.json()).toMatchObject({ deleted: true, related: ['timeEntries (active): will be deleted'] });
        expect(calls.map(call => call.method)).toEqual(['GET', 'DELETE']);
    });

    it('is destructive and hidden in read-only mode', async function() {
        const client = await connect({ readOnly: false });
        const { tools } = await client.listTools();
        const byName = new Map(tools.map(tool => [tool.name, tool.annotations]));

        expect(byName.get('tmetric_delete_project')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
        expect(byName.get('tmetric_copy_project')).toMatchObject({ readOnlyHint: false, destructiveHint: false });

        const readOnly = await connect({ readOnly: true });
        const names = (await readOnly.listTools()).tools.map(tool => tool.name);
        expect(names).toContain('tmetric_get_project_details');
        expect(names).not.toContain('tmetric_delete_project');
    });
});

describe('project tools', function() {
    it('delete preview copes with an empty related-entities response', async function() {
        mockApi([{ method: 'GET', path: `${acc}/projects/relatedEntities`, status: 204 }]);
        const client = await connect();

        const response = await callTool(client, 'tmetric_delete_project', { accountId: ACCOUNT_ID, projectId: 9 });

        expect(response.isError).toBe(false);
        expect(response.json()).toMatchObject({ deleted: false, related: ['No related data.'] });
    });

    it('list_projects sends filters', async function() {
        const calls = mockApi([{ method: 'GET', path: `${acc}/projects`, body: [] }]);
        const client = await connect();

        await callTool(client, 'tmetric_list_projects', {
            accountId: ACCOUNT_ID, clientId: [0, 5], status: 'active', billing: 'fixedFee', budget: 'yes'
        });

        expect(calls[0].query.getAll('clientId')).toEqual(['0', '5']);
        const filters = Object.fromEntries([...calls[0].query].filter(([key]) => key !== 'clientId'));
        expect(filters).toEqual({ status: 'active', billing: 'fixedFee', budget: 'yes' });
    });

    it('create_project prefers clientId over clientName', async function() {
        const calls = mockApi([{ method: 'POST', path: `${acc}/projects`, status: 201, body: { id: 9 } }]);
        const client = await connect();

        await callTool(client, 'tmetric_create_project', { accountId: ACCOUNT_ID, name: 'Site', clientId: 3, clientName: 'Ignored' });

        expect(calls[0].body).toEqual({ name: 'Site', client: { id: 3 } });
    });

    it.each([
        ['tmetric_patch_project', { projectId: 9 }],
        ['tmetric_bulk_update_projects', { projectIds: [9] }]
    ])('%s refuses an empty change', async function(tool, args) {
        const calls = mockApi([]);
        const client = await connect();

        const response = await callTool(client, tool, { accountId: ACCOUNT_ID, ...args });

        expect(response.isError).toBe(true);
        expect(calls).toHaveLength(0);
    });

    it('creating a project refreshes cached project names', async function() {
        const calls = mockApi([
            { method: 'GET', path: `${acc}/timeentries/projects`, body: [{ id: 9, name: 'Site' }], once: true },
            { method: 'GET', path: `${acc}/timeentries/projects`, body: [{ id: 9, name: 'Site' }, { id: 10, name: 'Mobile' }] },
            { method: 'GET', path: `${acc}/timeentries`, body: [] },
            { method: 'GET', path: `${acc}/timeentries/latest`, body: null },
            { method: 'POST', path: `${acc}/projects`, status: 201, body: { id: 10 } },
            { method: 'POST', path: `${acc}/timeentries`, status: 201, body: { id: 50 } }
        ]);
        const client = await connect();
        const entry = (project: string) => ({ startTime: '2026-01-05T09:00:00', endTime: '2026-01-05T10:00:00', project: { name: project } });

        await callTool(client, 'tmetric_create_time_entry', { accountId: ACCOUNT_ID, entry: entry('Site') });
        await callTool(client, 'tmetric_create_project', { accountId: ACCOUNT_ID, name: 'Mobile' });
        const response = await callTool(client, 'tmetric_create_time_entry', { accountId: ACCOUNT_ID, entry: entry('Mobile') });

        expect(response.isError).toBe(false);
        expect(calls.filter(call => call.path === `${acc}/timeentries/projects`)).toHaveLength(2);
    });
});

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { tmetricRequest, resolveAccountId } from '../client.js';
import { clearLookupCache } from '../lookup.js';
import { dateSchema } from '../time.js';
import type { TMetricProject } from '../types.js';
import {
    destructive, READ, result, safe, write
} from './utils.js';

const accountIdSchema = z.number().int().optional().describe('TMetric account ID');
const statusSchema = z.enum(['active', 'done', 'archived']);
const INVOICE_METHODS = ['byProjectRate', 'byPersonRate', 'byWorkTypeRate', 'fixedFee', 'fixedFeeCompound'] as const;

interface RelatedEntity {
    relationStatus: 'none' | 'active' | 'inactive';
    deleteBehavior: 'delete' | 'detach' | 'restrict';
}

type RelatedEntities = Record<string, RelatedEntity>;

interface RelatedEntitiesRow {
    projectId: number;
    relatedEntities: RelatedEntities;
}

function relatedEntitiesPath(accountId: number, projectIds: number[]): string {
    const params = new URLSearchParams();
    for (const id of projectIds) {
        params.append('projectId', String(id));
    }

    return `/accounts/${accountId}/projects/relatedEntities?${params}`;
}

/** One line per kind of related data: what exists and what deleting the project does to it. */
function describeRelated(related: RelatedEntities): { lines: string[]; blocked: string[] } {
    const lines: string[] = [];
    const blocked: string[] = [];
    for (const [kind, entity] of Object.entries(related)) {
        if (entity.relationStatus === 'none') {
            continue;
        }
        const effect = { delete: 'will be deleted', detach: 'will be detached from the project', restrict: 'blocks deletion' }[entity.deleteBehavior];
        lines.push(`${kind} (${entity.relationStatus}): ${effect}`);
        if (entity.deleteBehavior === 'restrict') {
            blocked.push(kind);
        }
    }

    return { lines, blocked };
}

export function registerProjectTools(server: McpServer): void {
    server.registerTool(
        'tmetric_list_projects',
        { title:       'List Projects',
            description: 'List projects visible to the current user, optionally filtered by client, status, billing type and budget.',
            inputSchema: {
                accountId: accountIdSchema,
                clientId:  z.array(z.number().int()).optional().describe('Only these client IDs. 0 means projects without a client.'),
                status:    z.enum(['any', 'active', 'done', 'archived', 'activeAndDone']).optional().describe('Project status filter'),
                billing:   z.enum(['any', 'nonBillable', 'timeAndMaterials', 'fixedFee']).optional().describe('Billing type filter'),
                budget:    z.enum(['any', 'yes', 'no']).optional().describe('Only projects with (yes) or without (no) a budget')
            },
            annotations: READ },
        function({
            accountId: explicitAccountId, clientId, status, billing, budget
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const params = new URLSearchParams();
                for (const id of clientId ?? []) {
                    params.append('clientId', String(id));
                }
                for (const [key, value] of Object.entries({ status, billing, budget })) {
                    if (value !== undefined) {
                        params.set(key, value);
                    }
                }
                const query = params.toString() ? `?${params}` : '';
                const data = await tmetricRequest<TMetricProject[]>('GET', `/accounts/${accountId}/projects${query}`);

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_get_project_details',
        { title: 'Get Project Details',
            description:
        'Get a project\'s summary and financials: managers, budget and spend, revenue and optionally costs, ' +
        'for the project lifetime or the recurring budget period containing a date. ' +
        'Available to workspace Owners and Super Admins on Trial, Pro and Business plans.',
            inputSchema: { accountId:    accountIdSchema,
                projectId:    z.number().int().describe('Project ID'),
                includeCosts: z.boolean().optional().describe('Include cost amounts'),
                date:         dateSchema.optional().describe('Date YYYY-MM-DD that selects the recurring budget period. Defaults to today.') },
            annotations: READ },
        function({ accountId: explicitAccountId, projectId, includeCosts, date }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const params = new URLSearchParams();
                if (includeCosts !== undefined) {
                    params.set('includeCosts', String(includeCosts));
                }
                if (date) {
                    params.set('date', date);
                }
                const query = params.toString() ? `?${params}` : '';
                const data = await tmetricRequest<unknown>('GET', `/accounts/${accountId}/projects/${projectId}/details${query}`);

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_get_project_managers',
        { title: 'Get Project Managers',
            description:
        'List users assigned as Project Manager to at least one project. ' +
        'Archived projects are skipped unless includeArchived is true.',
            inputSchema: { accountId:       accountIdSchema,
                includeArchived: z.boolean().optional().describe('Include managers of archived projects') },
            annotations: READ },
        function({ accountId: explicitAccountId, includeArchived }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const query = includeArchived !== undefined ? `?includeArchived=${includeArchived}` : '';
                const data = await tmetricRequest<unknown[]>('GET', `/accounts/${accountId}/projects/managers${query}`);

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_get_project_related_entities',
        { title: 'Get Project Related Entities',
            description:
        'For each project, show which related data exists (time entries, tasks, expenses, timesheets, recurring invoice templates) ' +
        'and what deleting the project would do to it: delete, detach, or block the deletion.',
            inputSchema: { accountId:  accountIdSchema,
                projectIds: z.array(z.number().int()).min(1).describe('Project IDs') },
            annotations: READ },
        function({ accountId: explicitAccountId, projectIds }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const data = await tmetricRequest<RelatedEntitiesRow[]>('GET', relatedEntitiesPath(accountId, projectIds));

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_create_project',
        { title: 'Create Project',
            description:
        'Create a project. The client can be given by ID or by name; a client name that does not exist is created with the project. ' +
        'Project names must be unique per client.',
            inputSchema: {
                accountId:     accountIdSchema,
                name:          z.string().min(1).describe('Project name'),
                clientId:      z.number().int().optional().describe('Existing client ID'),
                clientName:    z.string().optional().describe('Client name, used when clientId is not given. Created if missing.'),
                status:        statusSchema.optional().describe('Initial status. Defaults to active.'),
                isBillable:    z.boolean().optional().describe('Whether time on the project is billable'),
                invoiceMethod: z.enum(INVOICE_METHODS).optional().describe('Billing rate strategy for invoices'),
                iconUrl:       z.string().optional().describe('URL of a project icon (svg, png or jpeg)')
            },
            annotations: write(false) },
        function({
            accountId: explicitAccountId, name, clientId, clientName, status, isBillable, invoiceMethod, iconUrl
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const body: Record<string, unknown> = { name };
                if (clientId !== undefined) {
                    body.client = { id: clientId };
                } else if (clientName) {
                    body.client = { name: clientName };
                }
                for (const [key, value] of Object.entries({ status, isBillable, invoiceMethod, iconUrl })) {
                    if (value !== undefined) {
                        body[key] = value;
                    }
                }
                const data = await tmetricRequest<TMetricProject>('POST', `/accounts/${accountId}/projects`, body);
                clearLookupCache();

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_patch_project',
        { title: 'Patch Project',
            description:
        'Change a project\'s status, budget size or client. Omitted fields stay unchanged. ' +
        'Pass clientId null to remove the client and budgetSize null to remove the budget. Archived clients cannot be assigned.',
            inputSchema: {
                accountId:  accountIdSchema,
                projectId:  z.number().int().describe('Project ID'),
                status:     statusSchema.optional().describe('New status'),
                budgetSize: z.number().nullable().optional().describe('Budget in hours (hour budgets) or money (fee budgets). null removes it.'),
                clientId:   z.number().int().nullable().optional().describe('Client ID to assign. null removes the client.')
            },
            annotations: write(true) },
        function({
            accountId: explicitAccountId, projectId, status, budgetSize, clientId
        }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const body: Record<string, unknown> = {};
                if (status !== undefined) {
                    body.status = status;
                }
                if (budgetSize !== undefined) {
                    body.budgetSize = budgetSize;
                }
                if (clientId !== undefined) {
                    body.client = clientId === null ? null : { id: clientId };
                }
                if (Object.keys(body).length === 0) {
                    throw new Error('Pass at least one of status, budgetSize or clientId.');
                }
                const data = await tmetricRequest<unknown>('PATCH', `/accounts/${accountId}/projects/${projectId}`, body);
                clearLookupCache();

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_bulk_update_projects',
        { title:       'Bulk Update Projects',
            description: 'Set the same status and/or client on several projects. Pass clientId null to remove the client.',
            inputSchema: { accountId:  accountIdSchema,
                projectIds: z.array(z.number().int()).min(1).describe('Project IDs'),
                status:     statusSchema.optional().describe('Status to set'),
                clientId:   z.number().int().nullable().optional().describe('Client ID to set. null removes the client.') },
            annotations: write(true) },
        function({ accountId: explicitAccountId, projectIds, status, clientId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const update: Record<string, unknown> = {};
                if (status !== undefined) {
                    update.status = status;
                }
                if (clientId !== undefined) {
                    update.client = clientId === null ? null : { id: clientId };
                }
                if (Object.keys(update).length === 0) {
                    throw new Error('Pass status, clientId or both.');
                }
                const data = await tmetricRequest<TMetricProject[]>('POST', `/accounts/${accountId}/projects/bulk`, { projects: projectIds, update });
                clearLookupCache();

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_copy_project',
        { title:       'Copy Project',
            description: 'Create an active copy of a project. The copy keeps the client if that client is active. The source project is unchanged.',
            inputSchema: { accountId: accountIdSchema,
                projectId: z.number().int().describe('ID of the project to copy') },
            annotations: write(false) },
        function({ accountId: explicitAccountId, projectId }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const data = await tmetricRequest<unknown>('POST', `/accounts/${accountId}/projects/${projectId}/copy`);
                clearLookupCache();

                return result(data);
            });
        }
    );

    server.registerTool(
        'tmetric_delete_project',
        { title: 'Delete Project',
            description:
        'Permanently delete a project. Without confirm=true nothing is deleted: the response lists the project\'s related data ' +
        '(time entries, tasks, expenses, timesheets, invoice templates) and whether each would be deleted, detached or block the deletion. ' +
        'Show that to the user, then call again with confirm=true.',
            inputSchema: { accountId: accountIdSchema,
                projectId: z.number().int().describe('ID of the project to delete'),
                confirm:   z.boolean().optional().describe('true to delete after reviewing the related data. Omit to preview only.') },
            annotations: destructive(true) },
        function({ accountId: explicitAccountId, projectId, confirm }) {
            return safe(async function() {
                const accountId = await resolveAccountId(explicitAccountId);
                const rows = await tmetricRequest<RelatedEntitiesRow[]>('GET', relatedEntitiesPath(accountId, [projectId]));
                const related = (rows ?? []).find(row => row.projectId === projectId)?.relatedEntities ?? {};
                const { lines, blocked } = describeRelated(related);
                const summary = lines.length > 0 ? lines : ['No related data.'];

                if (!confirm) {
                    const next = blocked.length > 0 ?
                        `TMetric will refuse the deletion while these exist: ${blocked.join(', ')}.` :
                        'Call again with confirm=true to delete.';

                    return result({
                        deleted: false, projectId, related: summary, relatedEntities: related, message: `Nothing was deleted. ${next}`
                    });
                }

                await tmetricRequest<void>('DELETE', `/accounts/${accountId}/projects/${projectId}`);
                clearLookupCache();

                return result({ deleted: true, projectId, related: summary, relatedEntities: related });
            });
        }
    );
}

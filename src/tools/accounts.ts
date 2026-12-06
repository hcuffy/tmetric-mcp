import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { tmetricRequest } from '../client.js';
import type { TMetricUser } from '../types.js';
import { result, safe } from './utils.js';

export function registerAccountTools(server: McpServer): void {
    server.registerTool(
        'tmetric_get_accounts',
        { title: 'Get Accounts',
            description:
        'List all TMetric workspaces (accounts) available to the current user, read from GET /user. ' +
        'Use the returned account IDs when calling other tools that require an accountId.',
            inputSchema: {},
            annotations: { readOnlyHint: true, idempotentHint: true } },
        function() {
            return safe(async function() {
                const user = await tmetricRequest<TMetricUser>('GET', '/user');

                return result(user.accounts ?? []);
            });
        }
    );
}

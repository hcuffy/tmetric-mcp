import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
    registerAccountTools, registerTimeEntryTools, registerProjectTools, registerTaskTools, registerUserTools, registerReportTools
} from './tools/index.js';

export interface ToolGroup {
    name: string;
    register: typeof registerAccountTools;
}

/** Tool groups in registration order. The docs generator uses the same list for README headings. */
export const TOOL_GROUPS: ToolGroup[] = [
    { name: 'Accounts', register: registerAccountTools },
    { name: 'Users', register: registerUserTools },
    { name: 'Time Entries', register: registerTimeEntryTools },
    { name: 'Tasks', register: registerTaskTools },
    { name: 'Projects', register: registerProjectTools },
    { name: 'Reports', register: registerReportTools }
];

// package.json sits one level above both src/ and dist/, and npm always ships it.
const pkg = createRequire(import.meta.url)('../package.json') as { version: string };

export const SERVER_VERSION = pkg.version;

export function createServer(groups: ToolGroup[] = TOOL_GROUPS): McpServer {
    const server = new McpServer({ name:    'tmetric',
        version: SERVER_VERSION });

    for (const group of groups) {
        group.register(server);
    }

    return server;
}

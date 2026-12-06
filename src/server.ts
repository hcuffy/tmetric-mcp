import { createRequire } from 'node:module';
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { isReadOnly } from './config.js';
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

export interface ServerOptions {
    groups?: ToolGroup[];
    /** Hide every tool that is not read-only. Defaults to TMETRIC_READ_ONLY. */
    readOnly?: boolean;
}

/**
 * Wrap registerTool so every tool must declare readOnlyHint (and destructiveHint when it writes),
 * and so write tools are dropped in read-only mode.
 */
function guardRegistration(server: McpServer, readOnly: boolean): void {
    type Register = (name: string, config: { annotations?: ToolAnnotations }, callback: unknown) => RegisteredTool;
    const register = server.registerTool.bind(server) as unknown as Register;

    function guarded(name: string, config: { annotations?: ToolAnnotations }, callback: unknown): RegisteredTool {
        const hints = config.annotations;
        if (typeof hints?.readOnlyHint !== 'boolean') {
            throw new Error(`Tool ${name} must set annotations.readOnlyHint.`);
        }
        if (!hints.readOnlyHint && typeof hints.destructiveHint !== 'boolean') {
            throw new Error(`Write tool ${name} must set annotations.destructiveHint.`);
        }
        const tool = register(name, config, callback);
        if (readOnly && !hints.readOnlyHint) {
            tool.remove();
        }

        return tool;
    }

    server.registerTool = guarded as unknown as typeof server.registerTool;
}

export function createServer(options: ServerOptions = {}): McpServer {
    const { groups = TOOL_GROUPS, readOnly = isReadOnly() } = options;
    const server = new McpServer({ name:    'tmetric',
        version: SERVER_VERSION });
    guardRegistration(server, readOnly);

    for (const group of groups) {
        group.register(server);
    }

    return server;
}

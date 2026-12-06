#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { validateTokenAtStartup } from './client.js';
import { validateConfig } from './config.js';
import { createServer } from './server.js';

validateTokenAtStartup();
validateConfig();

const server = createServer();

async function main(): Promise<void> {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    process.stderr.write('TMetric MCP server running on stdio\n');
}

process.on('SIGINT', async() => {
    await server.close();
    process.exit(0);
});

main().catch(err => {
    process.stderr.write(`Fatal error: ${String(err)}\n`);
    process.exit(1);
});

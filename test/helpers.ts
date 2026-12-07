import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { vi } from 'vitest';
import { createServer, type ServerOptions } from '../src/server.js';

export const ACCOUNT_ID = 1001;

export interface MockRoute {
    method: string;
    /** Path after /api/v3, without the query string. A RegExp is matched against the same string. */
    path: string | RegExp;
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
    /** Consume the route after its first match, so a later route with the same path can answer the next call. */
    once?: boolean;
}

export interface RecordedCall {
    method: string;
    path: string;
    query: URLSearchParams;
    body: unknown;
    headers: Headers;
}

function matches(route: MockRoute, method: string, path: string): boolean {
    if (route.method !== method) {
        return false;
    }

    return typeof route.path === 'string' ? route.path === path : route.path.test(path);
}

/** Replace global fetch with a router over the given routes. Returns the list of calls it receives. */
export function mockApi(routes: MockRoute[]): RecordedCall[] {
    const calls: RecordedCall[] = [];
    const pending = [...routes];

    vi.stubGlobal('fetch', vi.fn(function(input: string | URL, init?: RequestInit): Promise<Response> {
        const url = new URL(String(input));
        const path = url.pathname.replace(/^\/api\/v3/, '');
        const method = init?.method ?? 'GET';
        const rawBody = typeof init?.body === 'string' ? init.body : undefined;
        calls.push({
            method,
            path,
            query:   url.searchParams,
            body:    rawBody !== undefined ? JSON.parse(rawBody) : undefined,
            headers: new Headers(init?.headers)
        });

        const index = pending.findIndex(function(route) {
            return matches(route, method, path);
        });
        if (index === -1) {
            return Promise.resolve(new Response(`Unmocked ${method} ${path}`, { status: 500, statusText: 'Unmocked' }));
        }
        const route = pending[index];
        if (route.once) {
            pending.splice(index, 1);
        }
        const status = route.status ?? 200;
        const body = status === 204 || route.body === undefined ? null : JSON.stringify(route.body);

        return Promise.resolve(new Response(body, { status,
            headers: { 'Content-Type': 'application/json', ...route.headers } }));
    }));

    return calls;
}

export async function connect(options?: ServerOptions): Promise<Client> {
    const server = createServer(options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientTransport);

    return client;
}

export interface ToolCallResult {
    isError: boolean;
    text: string;
    json: <T = unknown>() => T;
}

export async function callTool(client: Client, name: string, args: Record<string, unknown> = {}): Promise<ToolCallResult> {
    const response = await client.callTool({ name, arguments: args });
    const content = response.content as Array<{ type: string; text: string }>;
    const text = content[0]?.text ?? '';

    return { isError: response.isError === true,
        text,
        json<T>() {
            return JSON.parse(text) as T;
        } };
}

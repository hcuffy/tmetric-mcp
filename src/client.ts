import { envAccountId } from './config.js';

const BASE_URL = 'https://app.tmetric.com/api/v3';

export const TOKEN_HELP =
    'Get a new token at app.tmetric.com: click your name (bottom left) → My Profile → Get new API token, ' +
    'then update TMETRIC_API_TOKEN.';

function requireToken(): string {
    const token = process.env.TMETRIC_API_TOKEN;
    if (!token) {
        throw new Error(
            `TMETRIC_API_TOKEN is not set. Add it to your environment or MCP server env block. ${TOKEN_HELP}`
        );
    }

    return token;
}

export interface RetryOptions {
    /** Retries after the first attempt when TMetric answers 429. */
    maxRetries: number;
    /** Delay before the first retry. Each retry doubles it. Retry-After overrides it. */
    baseDelayMs: number;
    /** Upper bound for a single wait. */
    maxDelayMs: number;
}

const DEFAULT_RETRY: RetryOptions = { maxRetries: 3, baseDelayMs: 1000, maxDelayMs: 30000 };
let retryOptions: RetryOptions = { ...DEFAULT_RETRY };

/** Override retry timing. Pass no argument to restore the defaults. */
export function setRetryOptions(options?: Partial<RetryOptions>): void {
    retryOptions = { ...DEFAULT_RETRY, ...options };
}

export class TMetricApiError extends Error {
    constructor(message: string, readonly status: number, readonly apiMessage?: string) {
        super(message);
        this.name = 'TMetricApiError';
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise(function(resolve) {
        setTimeout(resolve, ms);
    });
}

function retryDelay(response: Response, attempt: number): number {
    const header = response.headers.get('Retry-After');
    const seconds = header !== null ? Number(header) : NaN;
    const delay = Number.isFinite(seconds) ? seconds * 1000 : retryOptions.baseDelayMs * 2 ** attempt;

    return Math.min(delay, retryOptions.maxDelayMs);
}

async function readApiMessage(response: Response): Promise<string> {
    const text = await response.text().catch(() => '');
    try {
        const parsed = JSON.parse(text) as { message?: unknown };
        if (typeof parsed.message === 'string' && parsed.message) {
            return parsed.message;
        }
    } catch {
        // Not JSON: fall through to the raw text.
    }

    return text;
}

function describeError(method: string, path: string, status: number, apiMessage: string): string {
    const request = `TMetric ${method} ${path}`;
    const detail = apiMessage ? ` TMetric says: ${apiMessage}.` : '';

    switch (status) {
    case 400:
        return `${request} was rejected as invalid (400).${detail} ` +
                'Check the parameters: dates use YYYY-MM-DD, timestamps use YYYY-MM-DDTHH:mm:ss, IDs must exist.';
    case 401:
        return `${request} failed: the API token was rejected (401). ` +
                `Tokens are valid for 1 year, and generating a new token invalidates the old one. ${TOKEN_HELP}`;
    case 403:
        return `${request} was denied (403).${detail} ` +
                'Your role in this workspace may not allow this action, or the accountId belongs to another workspace.';
    case 404:
        return `${request} found nothing (404).${detail} ` +
                'Check that the IDs exist (accountId, timeEntryId, taskId, projectId).';
    case 429:
        return `${request} is being throttled by TMetric (429) and still failed after ${retryOptions.maxRetries} retries. ` +
                'Wait a minute and try again.';
    default:
        return `${request} failed with ${status}.${detail}`;
    }
}

export async function tmetricRequest<T>(
    method: string,
    path: string,
    body?: unknown
): Promise<T> {
    const init: RequestInit = { method,
        headers: { Authorization:  `Bearer ${requireToken()}`,
            'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined };

    let response = await fetch(`${BASE_URL}${path}`, init);
    for (let attempt = 0; response.status === 429 && attempt < retryOptions.maxRetries; attempt++) {
        await sleep(retryDelay(response, attempt));
        response = await fetch(`${BASE_URL}${path}`, init);
    }

    if (!response.ok) {
        const apiMessage = await readApiMessage(response);
        throw new TMetricApiError(describeError(method, path, response.status, apiMessage), response.status, apiMessage || undefined);
    }

    const text = await response.text();
    if (response.status === 204 || text === '') {
        return undefined as T;
    }

    return JSON.parse(text) as T;
}

let cachedAccountId: number | undefined;

/**
 * Resolve accountId in this order: the explicit argument, TMETRIC_ACCOUNT_ID,
 * then GET /user (activeAccountId, or the only account). Throws with the list of
 * accounts when the choice is ambiguous.
 */
export async function resolveAccountId(explicit?: number): Promise<number> {
    if (explicit !== undefined) {
        return explicit;
    }

    const fromEnv = envAccountId();
    if (fromEnv !== undefined) {
        return fromEnv;
    }

    if (cachedAccountId !== undefined) {
        return cachedAccountId;
    }

    const user = await tmetricRequest<{
    activeAccountId?: number;
    accounts?: Array<{ id: number; name: string }>;
  }>('GET', '/user');

    if (user.activeAccountId) {
        cachedAccountId = user.activeAccountId;

        return cachedAccountId;
    }

    if (user.accounts && user.accounts.length === 1) {
        cachedAccountId = user.accounts[0].id;

        return cachedAccountId;
    }

    if (user.accounts && user.accounts.length > 1) {
        const list = user.accounts
            .map(account => `${account.id} (${account.name})`)
            .join(', ');
        throw new Error(
            `Multiple TMetric accounts found: ${list}. ` +
        'Pass an explicit accountId parameter or set TMETRIC_ACCOUNT_ID.'
        );
    }

    throw new Error(
        'Could not resolve accountId from GET /user response. ' +
      'Pass an explicit accountId parameter or set TMETRIC_ACCOUNT_ID.'
    );
}

/** Clear the cached accountId (useful for testing or account switching). */
export function clearAccountIdCache(): void {
    cachedAccountId = undefined;
}

/** Validate token is present at startup — call this before connecting transport. */
export function validateTokenAtStartup(): void {
    requireToken();
}

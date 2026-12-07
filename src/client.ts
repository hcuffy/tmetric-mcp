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

/** Abort a single request after this long, so a hung connection cannot block a tool call forever. */
const REQUEST_TIMEOUT_MS = 30000;

/** Longest API error text copied into a tool error. HTML error pages can be large. */
const MAX_ERROR_TEXT = 500;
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
    // Retry-After is either a number of seconds or an HTTP date.
    const dateDelay = header !== null && !Number.isFinite(seconds) ? Date.parse(header) - Date.now() : NaN;
    let delay = retryOptions.baseDelayMs * 2 ** attempt;
    if (Number.isFinite(seconds)) {
        delay = seconds * 1000;
    } else if (Number.isFinite(dateDelay)) {
        delay = dateDelay;
    }

    return Math.min(Math.max(delay, 0), retryOptions.maxDelayMs);
}

async function readApiMessage(response: Response): Promise<string> {
    let text = await response.text().catch(() => '');
    try {
        const parsed = JSON.parse(text) as { message?: unknown };
        if (typeof parsed.message === 'string' && parsed.message) {
            text = parsed.message;
        }
    } catch {
        // Not JSON: fall through to the raw text.
    }

    return text.length > MAX_ERROR_TEXT ? `${text.slice(0, MAX_ERROR_TEXT)}…` : text;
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

/** Like tmetricRequest, but also returns the HTTP status, for endpoints where 206 means a truncated list. */
export async function tmetricRequestWithStatus<T>(
    method: string,
    path: string,
    body?: unknown
): Promise<{ status: number; data: T }> {
    const init: RequestInit = { method,
        headers: { Authorization:  `Bearer ${requireToken()}`,
            'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined };

    async function send(): Promise<Response> {
        try {
            return await fetch(`${BASE_URL}${path}`, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        } catch (err) {
            if (err instanceof Error && err.name === 'TimeoutError') {
                throw new Error(`TMetric ${method} ${path} timed out after ${REQUEST_TIMEOUT_MS / 1000} seconds. Try again later.`, { cause: err });
            }
            throw new Error(`TMetric ${method} ${path} could not be reached: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
        }
    }

    let response = await send();
    for (let attempt = 0; response.status === 429 && attempt < retryOptions.maxRetries; attempt++) {
        await sleep(retryDelay(response, attempt));
        response = await send();
    }

    if (!response.ok) {
        const apiMessage = await readApiMessage(response);
        throw new TMetricApiError(describeError(method, path, response.status, apiMessage), response.status, apiMessage || undefined);
    }

    const text = await response.text();
    if (response.status === 204 || text === '') {
        return { status: response.status, data: undefined as T };
    }

    return { status: response.status, data: JSON.parse(text) as T };
}

export async function tmetricRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
    return (await tmetricRequestWithStatus<T>(method, path, body)).data;
}

export interface CurrentUser {
    activeAccountId?: number;
    accounts?: Array<{ id: number; name: string }>;
    timeZone?: { id?: string };
}

let currentUser: Promise<CurrentUser> | undefined;

/**
 * GET /user, fetched once per session. Concurrent callers share one request.
 * A failed request is not cached, so the next call retries.
 */
export function getCurrentUser(): Promise<CurrentUser> {
    if (!currentUser) {
        currentUser = tmetricRequest<CurrentUser>('GET', '/user');
        currentUser.catch(function() {
            currentUser = undefined;
        });
    }

    return currentUser;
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

    const user = await getCurrentUser();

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

/** Clear the cached accountId and user profile (useful for testing or account switching). */
export function clearAccountIdCache(): void {
    cachedAccountId = undefined;
    currentUser = undefined;
}

/** Validate token is present at startup — call this before connecting transport. */
export function validateTokenAtStartup(): void {
    requireToken();
}

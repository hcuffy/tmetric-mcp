export function result(data: unknown) {
    return { content: [{ type: 'text' as const, text: JSON.stringify(data) }] };
}

export function errorResult(err: unknown) {
    const text = err instanceof Error ? err.message : String(err);

    return { content: [{ type: 'text' as const, text }],
        isError: true as const };
}

export async function safe<T>(fn: () => Promise<T>): Promise<T | ReturnType<typeof errorResult>> {
    try {
        return await fn();
    } catch (err) {
        return errorResult(err);
    }
}

/** `?userId=N` when a user is given, else an empty string. */
export function userQuery(userId: number | undefined): string {
    return userId !== undefined ? `?userId=${userId}` : '';
}

/** Annotations for GET tools. */
export const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: true } as const;

/** Annotations for tools that create or change data without destroying any. */
export function write(idempotent: boolean) {
    return { readOnlyHint: false, destructiveHint: false, idempotentHint: idempotent, openWorldHint: true } as const;
}

/** Annotations for tools that delete, replace or overwrite data. */
export function destructive(idempotent: boolean) {
    return { readOnlyHint: false, destructiveHint: true, idempotentHint: idempotent, openWorldHint: true } as const;
}

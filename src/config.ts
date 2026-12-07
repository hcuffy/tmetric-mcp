/** Environment configuration. Read on each call so tests can change env between cases. */

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

/** TMETRIC_READ_ONLY=1 hides every tool that writes or deletes. */
export function isReadOnly(): boolean {
    return TRUE_VALUES.has((process.env.TMETRIC_READ_ONLY ?? '').trim().toLowerCase());
}

/** TMETRIC_ACCOUNT_ID selects the workspace when no accountId argument is passed. */
export function envAccountId(): number | undefined {
    const raw = process.env.TMETRIC_ACCOUNT_ID?.trim();
    if (!raw) {
        return undefined;
    }
    if (!/^\d+$/.test(raw)) {
        throw new Error(`TMETRIC_ACCOUNT_ID must be a numeric workspace ID, got "${raw}".`);
    }

    return Number(raw);
}

/** TMETRIC_TIMEZONE overrides the timezone from the TMetric profile. Must be an IANA name such as Europe/Berlin. */
export function envTimeZone(): string | undefined {
    const raw = process.env.TMETRIC_TIMEZONE?.trim();
    if (!raw) {
        return undefined;
    }
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: raw });
    } catch {
        throw new Error(`TMETRIC_TIMEZONE must be an IANA timezone name such as Europe/Berlin, got "${raw}".`);
    }

    return raw;
}

/** Throw on invalid configuration before the server starts. */
export function validateConfig(): void {
    envAccountId();
    envTimeZone();
}

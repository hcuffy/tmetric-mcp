import { z } from 'zod';
import { tmetricRequest } from './client.js';
import { envTimeZone } from './config.js';

/**
 * TMetric stores timestamps as wall-clock time without an offset, in the user's
 * profile timezone. This module turns tool input into that format and rejects
 * input that cannot be placed on the timeline unambiguously.
 */

const NAIVE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const WITH_OFFSET = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

export const TIMESTAMP_HELP =
    'Use YYYY-MM-DDTHH:mm:ss for wall-clock time in your TMetric profile timezone, ' +
    'or an ISO 8601 timestamp with an offset (for example 2026-01-05T09:00:00+01:00 or 2026-01-05T08:00:00Z), ' +
    'which is converted to your profile timezone.';

/** Zod schema for a timestamp argument. The format is checked again in normalizeTimestamp. */
export const timestampSchema = z.string().describe(`Timestamp. ${TIMESTAMP_HELP}`);

/** Zod schema for a YYYY-MM-DD date argument. */
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Dates must use YYYY-MM-DD');

let cachedProfileTimeZone: string | undefined;

/** Clear the cached profile timezone (useful for testing). */
export function clearTimeZoneCache(): void {
    cachedProfileTimeZone = undefined;
}

/** TMETRIC_TIMEZONE if set, else the timezone in the TMetric profile (GET /user), else the system timezone. */
export async function resolveTimeZone(): Promise<string> {
    const fromEnv = envTimeZone();
    if (fromEnv) {
        return fromEnv;
    }
    if (cachedProfileTimeZone) {
        return cachedProfileTimeZone;
    }
    const user = await tmetricRequest<{ timeZone?: { id?: string } }>('GET', '/user');
    cachedProfileTimeZone = user.timeZone?.id || Intl.DateTimeFormat().resolvedOptions().timeZone;

    return cachedProfileTimeZone;
}

/** Format an instant as YYYY-MM-DDTHH:mm:ss wall-clock time in the given timezone. */
export function formatInTimeZone(date: Date, timeZone: string): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year:      'numeric',
        month:     '2-digit',
        day:       '2-digit',
        hour:      '2-digit',
        minute:    '2-digit',
        second:    '2-digit'
    }).formatToParts(date);
    const get = (type: string) => parts.find(part => part.type === type)?.value ?? '00';

    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}

function isRealDateTime(match: RegExpMatchArray): boolean {
    const [year, month, day, hour, minute] = match.slice(1, 6).map(Number);
    const second = match[6] ? Number(match[6]) : 0;
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));

    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day &&
        hour < 24 && minute < 60 && second < 60;
}

/**
 * Convert a timestamp argument to TMetric's format. null and undefined pass through.
 * Wall-clock input is kept as is. Input with an offset is converted to the profile timezone.
 * Anything else throws.
 */
export async function normalizeTimestamp(value: string | null | undefined, field: string): Promise<string | null | undefined> {
    if (value === null || value === undefined) {
        return value;
    }
    const trimmed = value.trim();
    const naive = trimmed.match(NAIVE);
    if (naive) {
        if (!isRealDateTime(naive)) {
            throw new Error(`${field} "${value}" is not a real date and time. ${TIMESTAMP_HELP}`);
        }

        return naive[6] ? trimmed : `${trimmed}:00`;
    }
    if (WITH_OFFSET.test(trimmed)) {
        const instant = new Date(trimmed);
        if (Number.isNaN(instant.getTime())) {
            throw new Error(`${field} "${value}" is not a real date and time. ${TIMESTAMP_HELP}`);
        }

        return formatInTimeZone(instant, await resolveTimeZone());
    }
    throw new Error(`${field} "${value}" is ambiguous or not a timestamp. ${TIMESTAMP_HELP}`);
}

/** The current wall-clock time in the profile timezone. */
export async function nowInProfileTimeZone(): Promise<string> {
    return formatInTimeZone(new Date(), await resolveTimeZone());
}

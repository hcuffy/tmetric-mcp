import { afterEach, beforeEach, vi } from 'vitest';
import { clearAccountIdCache, setRetryOptions } from '../src/client.js';
import { clearLookupCache } from '../src/lookup.js';
import { clearTimeZoneCache } from '../src/time.js';

beforeEach(function() {
    vi.stubEnv('TMETRIC_API_TOKEN', 'test-token');
    clearAccountIdCache();
    clearTimeZoneCache();
    clearLookupCache();
    setRetryOptions({ baseDelayMs: 0, maxDelayMs: 5 });
});

afterEach(function() {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
});

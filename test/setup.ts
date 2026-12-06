import { afterEach, beforeEach, vi } from 'vitest';
import { clearAccountIdCache, setRetryOptions } from '../src/client.js';
import { clearTimeZoneCache } from '../src/time.js';

beforeEach(function() {
    vi.stubEnv('TMETRIC_API_TOKEN', 'test-token');
    clearAccountIdCache();
    clearTimeZoneCache();
    setRetryOptions({ baseDelayMs: 0, maxDelayMs: 5 });
});

afterEach(function() {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
});

import { afterEach, beforeEach, vi } from 'vitest';
import { clearAccountIdCache } from '../src/client.js';

beforeEach(function() {
    vi.stubEnv('TMETRIC_API_TOKEN', 'test-token');
    clearAccountIdCache();
});

afterEach(function() {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { request, onSessionInvalid } from '../src/api.js';

test('only a protected 401 for the current session triggers invalidation', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = globalThis.localStorage;
  let token = 'current-token';
  const invalidated = [];
  globalThis.localStorage = { getItem: () => token };
  const unsubscribe = onSessionInvalid((value) => invalidated.push(value));
  const reply = (status) => ({ status, ok: status < 400, json: async () => ({ message: 'Test response' }) });
  try {
    globalThis.fetch = async () => reply(401);
    await assert.rejects(request('/auth/profile'), (error) => error.status === 401);
    assert.deepEqual(invalidated, ['current-token']);
    invalidated.length = 0;
    for (const path of ['/auth/login', '/auth/password-reset/request', '/auth/password-reset/verify', '/auth/password-reset/confirm']) {
      await assert.rejects(request(path), (error) => error.status === 401);
    }
    globalThis.fetch = async () => reply(403);
    await assert.rejects(request('/auth/profile'), (error) => error.status === 403);
    globalThis.fetch = async () => { throw new TypeError('Network failure'); };
    await assert.rejects(request('/auth/profile'), (error) => error.status === 0);
    globalThis.fetch = async () => { token = 'new-token'; return reply(401); };
    await assert.rejects(request('/auth/profile'), (error) => error.status === 401);
    assert.deepEqual(invalidated, [], 'Public errors, permissions, network failures and stale responses must preserve the session');
    unsubscribe();
    globalThis.fetch = async () => reply(401);
    await assert.rejects(request('/auth/profile'));
    assert.deepEqual(invalidated, [], 'Subscription cleanup must remove the listener');
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});

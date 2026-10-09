import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { api } from '../src/api.js';

const originalFetch = globalThis.fetch;
const originalStorage = globalThis.localStorage;
let storage;
beforeEach(() => {
  storage = new Map();
  globalThis.localStorage = { getItem: (key) => storage.get(key) || null };
});
afterEach(() => { globalThis.fetch = originalFetch; globalThis.localStorage = originalStorage; });

test('attaches the current token and sends credentials as JSON', async () => {
  storage.set('token', 'test-token');
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'http://localhost:4000/api/auth/login');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { email: 'x@guc.edu.eg', password: ' x ' });
    return { ok: true, json: async () => ({ user: { id: '1' }, token: 'new-token' }) };
  };
  assert.equal((await api.post('/auth/login', { email: 'x@guc.edu.eg', password: ' x ' })).data.token, 'new-token');
});

test('unauthenticated GET sends no Bearer token and forwards the abort signal', async () => {
  const signal = new AbortController().signal;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.method, 'GET');
    assert.equal(options.signal, signal);
    return { ok: true, json: async () => ({ user: null }) };
  };
  await api.get('/auth/me', { signal });
});

test('keeps server error messages and HTTP status for authentication handling', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ message: 'Log in again.' }) });
  await assert.rejects(api.get('/auth/me'), (error) => error.status === 401 && error.message === 'Log in again.');
});

test('reports connection failures and preserves cancellation', async () => {
  globalThis.fetch = async () => { throw new TypeError('network'); };
  await assert.rejects(api.get('/auth/me'), (error) => /The server could not be reached/.test(error.message) && error.code === 'NETWORK_ERROR');
  const cancellation = new Error('Cancelled'); cancellation.name = 'AbortError';
  globalThis.fetch = async () => { throw cancellation; };
  await assert.rejects(api.get('/auth/me'), (error) => error === cancellation);
});

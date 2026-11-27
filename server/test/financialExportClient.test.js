import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { request, onSessionInvalid } from '../../client/src/api.js';
import { exportExtraHoursFinancialRecords } from '../../client/src/advising/api.js';

test('FR127 download uses authenticated shared API, encoded filters and a Blob response', async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'fixture-token' } });
  try {
    mock.method(globalThis, 'fetch', async (url, options) => {
      const parsed = new URL(url); assert.ok(parsed.pathname.endsWith('/extra-hours-financial-records/export'));
      assert.equal(parsed.searchParams.get('q'), 'Ali & Ahmed'); assert.equal(parsed.searchParams.get('status'), 'REFUNDED');
      assert.equal(options.credentials, 'include'); assert.equal(options.headers.Authorization, 'Bearer fixture-token');
      return new Response('"Student ID"\r\n"60-55555"', { headers: { 'Content-Type': 'text/csv' } });
    });
    const blob = await exportExtraHoursFinancialRecords({ q: 'Ali & Ahmed', status: 'REFUNDED' });
    assert.ok(blob instanceof Blob); assert.ok((await blob.text()).includes('60-55555'));
  } finally { mock.restoreAll(); if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else delete globalThis.localStorage; }
});

test('FR127 preserves shared JSON requests, actionable download errors and expired-session handling', async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'fixture-token' } });
  let status = 200, invalidated = false;
  const unsubscribe = onSessionInvalid(() => { invalidated = true; });
  try {
    mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(status === 200 ? { success: true, data: { preserved: true } } : {
      success: false, error: { code: 'EXPORT_ERROR', message: 'Export failed', hint: 'Reload and retry' },
    }), { status, headers: { 'Content-Type': 'application/json' } }));
    assert.deepEqual(await request('/ordinary-json'), { preserved: true });
    status = 400;
    await assert.rejects(request('/export', { responseType: 'blob' }), error => error.code === 'EXPORT_ERROR' && error.hint === 'Reload and retry');
    status = 401; await assert.rejects(request('/export', { responseType: 'blob' })); assert.equal(invalidated, true);
  } finally { unsubscribe(); mock.restoreAll(); if (storage) Object.defineProperty(globalThis, 'localStorage', storage); else delete globalThis.localStorage; }
});

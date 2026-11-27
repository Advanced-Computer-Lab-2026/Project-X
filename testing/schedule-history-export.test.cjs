const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');

async function loadHistory() {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/advising/ScheduleHistory.jsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'], loader: { '.css': 'empty' },
    plugins: [{ name: 'mock-history-apis', setup(build) {
      build.onResolve({ filter: /client\/src\/api\.js$/ }, () => ({ path: 'root-api.js', namespace: 'history-test' }));
      build.onResolve({ filter: /advising\/api\.js$/ }, () => ({ path: 'advising-api.js', namespace: 'history-test' }));
      build.onLoad({ filter: /.*/, namespace: 'history-test' }, (args) => ({ contents: args.path === 'root-api.js'
        ? 'export async function request(){return {entries:[],total:0,page:1,pageSize:25,hasMore:false};}'
        : 'export async function exportScheduleHistoryCsv(){return new Blob();}', loader: 'js' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  return module.exports.default;
}

test('FR-126 adds an accessible Export CSV control in global and selected-student history views', async () => {
  const ScheduleHistory = await loadHistory();
  for (const props of [{}, { studentId: '64-00001', onBack() {} }]) {
    const html = renderToStaticMarkup(React.createElement(ScheduleHistory, props));
    assert.match(html, /Export CSV/);
    assert.match(html, /schedule-history-export/);
  }
});

test('FR-126 download helper carries the selected scope and filters and revokes the object URL', async () => {
  const { triggerScheduleHistoryDownload } = await import('../client/src/advising/scheduleHistoryExport.js');
  let args, appended, clicked, removed, revoked;
  const anchor = { click() { clicked = true; }, remove() { removed = true; } };
  await triggerScheduleHistoryDownload({
    exportCsv: async (value) => { args = value; return new Blob(['csv']); },
    studentId: '64-00001', filters: { action: 'Reopened', search: 'staff', startDate: '2026-04-24', endDate: '' },
    filename: 'student-schedule-activity-history.csv',
    documentRef: { createElement: () => anchor, body: { appendChild: (node) => { appended = node; } } },
    urlApi: { createObjectURL: () => 'blob:test', revokeObjectURL: (url) => { revoked = url; } },
    schedule: (callback) => callback(),
  });
  assert.deepEqual(args, { studentId: '64-00001', action: 'Reopened', search: 'staff', startDate: '2026-04-24', endDate: '' });
  assert.equal(appended, anchor); assert.equal(anchor.href, 'blob:test');
  assert.equal(anchor.download, 'student-schedule-activity-history.csv');
  assert.equal(clicked, true); assert.equal(removed, true); assert.equal(revoked, 'blob:test');
});

test('FR-126 export state prevents duplicate clicks, shows loading, and reports actionable failures', async () => {
  const { runScheduleHistoryExport } = await import('../client/src/advising/scheduleHistoryExport.js');
  const lock = { current: false }, loading = [], errors = [];
  let release; let calls = 0;
  const pending = new Promise((resolve) => { release = resolve; });
  const options = { lock, setLoading: (value) => loading.push(value), setError: (value) => errors.push(value), perform: async () => { calls += 1; await pending; } };
  const first = runScheduleHistoryExport(options);
  assert.equal(await runScheduleHistoryExport(options), false);
  assert.equal(calls, 1); assert.equal(lock.current, true);
  release(); assert.equal(await first, true);
  assert.deepEqual(loading, [true, false]); assert.deepEqual(errors, ['']);
  const failed = await runScheduleHistoryExport({ ...options, perform: async () => { throw Object.assign(new Error('Export unavailable'), { hint: 'Retry later.' }); } });
  assert.equal(failed, false); assert.equal(errors.at(-1), 'Export unavailable Retry later.');
  assert.equal(lock.current, false); assert.equal(loading.at(-1), false);
});

test('FR-126 API client sends authenticated global and selected-student requests with encoded filters', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => key === 'token' ? 'history-token' : null } });
  const { exportScheduleHistoryCsv } = await import('../client/src/advising/api.js');
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => { calls.push({ url: new URL(url), options }); return new Response('csv', { headers: { 'Content-Type': 'text/csv' } }); };
  try {
    const globalBlob = await exportScheduleHistoryCsv({ action: 'Processed', search: 'Ali & Omar', startDate: '2026-04-24' });
    const studentBlob = await exportScheduleHistoryCsv({ studentId: '64/0001', action: 'Reopened' });
    assert.ok(globalBlob instanceof Blob); assert.ok(studentBlob instanceof Blob);
    assert.equal(calls[0].url.pathname.endsWith('/advising-schedule-history/export'), true);
    assert.equal(calls[0].url.searchParams.get('search'), 'Ali & Omar');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer history-token');
    assert.equal(calls[0].options.credentials, 'include');
    assert.equal(calls[1].url.pathname.endsWith('/advising-schedule-history/students/64%2F0001/export'), true);
    assert.equal(calls[1].url.searchParams.get('action'), 'Reopened');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage); else delete globalThis.localStorage;
  }
});

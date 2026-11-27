const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');

async function loadStandingPanel() {
  const result = await esbuild.build({
    entryPoints: [path.resolve(__dirname, '../client/src/advising/SemesterStandingHistory.jsx')],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'],
    loader: { '.css': 'empty' },
    plugins: [{ name: 'mock-standing-api', setup(build) {
      build.onResolve({ filter: /api\.js$/ }, () => ({ path: 'api.js', namespace: 'standing-test' }));
      build.onLoad({ filter: /.*/, namespace: 'standing-test' }, () => ({ contents: 'export const request = async () => ({ records: [], warnings: [] });' }));
    } }],
  });
  const module = { exports: {} };
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(clientRequire, module, module.exports);
  return module.exports.default;
}

test('FR-118 Administrator panel presents empty historical state and finalization inputs without current GPA prefill', async () => {
  const Component = await loadStandingPanel();
  const html = renderToStaticMarkup(React.createElement(Component, { studentId: 'student-id' }));
  assert.match(html, /Loading finalized academic history/);
  assert.match(html, /Finalize semester standing/);
  assert.match(html, /Academic year/);
  assert.match(html, /Winter/);
  assert.match(html, /Spring/);
  assert.match(html, /Official finalized GPA/);
  assert.doesNotMatch(html, /value="[0-9.]+"/);
});

test('FR-118 panel remains Administrator-only in the redesigned Advising student record', () => {
  const app = fs.readFileSync(path.resolve(__dirname, '../client/src/App.jsx'), 'utf8');
  assert.match(app, /<article className="student-record"[\s\S]*?user\.role === 'ADMINISTRATOR' && selected\.type === 'Advising' && <section className="record-section"[^>]*><SemesterStandingHistory studentId=\{selected\.id\} \/>/);
});

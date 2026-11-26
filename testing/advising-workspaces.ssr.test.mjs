import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const clientRequire = createRequire(new URL('../client/package.json', import.meta.url));
const React = clientRequire('react');
const { renderToStaticMarkup } = clientRequire('react-dom/server');
const { createServer } = await import(pathToFileURL(clientRequire.resolve('vite')).href);

test('merged advising workspaces retain both features and their role boundaries', async () => {
  const vite = await createServer({ root: fileURLToPath(new URL('../client', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'error' });
  try {
    const { default: AdvisingStudents } = await vite.ssrLoadModule('/src/advising/AdvisingStudents.jsx');
    const { AuthContext } = await vite.ssrLoadModule('/src/context/AuthContext.jsx');
    const render = (role, initialWorkspaceTab = 'students') => renderToStaticMarkup(React.createElement(AuthContext.Provider,
      { value: { user: { id: 'user', role } } }, React.createElement(AdvisingStudents, { initialWorkspaceTab })));
    for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
      const html = render(role);
      assert.equal(html.includes('>Submitted graduation plans</button>'), role !== 'ADMINISTRATOR', role);
      assert.equal(html.includes('>Financial records</button>'), role !== 'ADVISOR', role);
      assert.ok(html.includes('>Students</button>'));
      assert.equal(render(role, 'graduation-plans').includes('aria-label="Submitted graduation plans"'), role !== 'ADMINISTRATOR', role);
    }
    const finance = render('COORDINATOR', 'financial-records');
    assert.ok(finance.includes('Financial records'));
    assert.ok(!finance.includes('aria-label="Submitted graduation plans"'));
    // Check the actual portal navigation, including its hidden drawer markup.
    const previousWindow = globalThis.window, previousStorage = globalThis.localStorage;
    globalThis.window = { matchMedia: () => ({ matches: true }), location: { search: '', pathname: '/', hash: '' } };
    globalThis.localStorage = { getItem: () => null };
    try {
      const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
      for (const role of ['ADVISING_STUDENT', 'NORMAL_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
        const html = renderToStaticMarkup(React.createElement(AuthContext.Provider,
          { value: { user: { id: 'user', role, fullName: 'Test User' }, loading: false } }, React.createElement(App)));
        assert.equal(html.includes('<span>Exit-exam requests</span>'), role === 'ADVISING_STUDENT', role);
      }
    } finally {
      if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
      if (previousStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = previousStorage;
    }
  } finally { await vite.close(); }
});

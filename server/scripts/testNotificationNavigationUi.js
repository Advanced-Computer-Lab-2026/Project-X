import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Mocked HTTP only: no database writes or outgoing email.
const root = fileURLToPath(new URL('../../', import.meta.url));
if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH.');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const { preview } = await import(pathToFileURL(resolve(root, 'client/node_modules/vite/dist/node/index.js')).href);
const app = await preview({ root: resolve(root, 'client'), configFile: false, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}) });
  for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
    const context = await browser.newContext({ viewport: { width: role === 'NORMAL_STUDENT' ? 390 : 1440, height: 900 } });
    await context.addInitScript(() => localStorage.setItem('token', 'test-token'));
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', async route => {
      const path = new URL(route.request().url()).pathname;
      let status = 503, data = { message: 'Preview data unavailable.' };
      if (path === '/api/auth/me') {
        status = 200;
        data = { user: { id: 'preview', role, fullName: 'Test Owner', email: role.endsWith('_STUDENT') ? 'owner@student.guc.edu.eg' : 'owner@guc.edu.eg' } };
      } else if (path === '/api/academic-terms') { status = 200; data = []; }
      else if (path === '/api/notifications') {
        status = 200;
        data = { notifications: [], unreadCount: 0, total: 0, hasMore: false, page: 1 };
      }
      await route.fulfill({ status, json: data });
    });
    await page.goto(`http://127.0.0.1:${app.httpServer.address().port}`);
    const inbox = page.getByRole('main', { name: 'Notifications', exact: true });
    const openInbox = async () => {
      await page.getByRole('button', { name: 'Notifications', exact: true }).click();
      await page.getByRole('button', { name: 'View all', exact: true }).click();
      await inbox.waitFor();
    };
    const assertClosed = async () => {
      await inbox.waitFor({ state: 'detached' });
      assert.equal(await page.locator('body').evaluate(body => body.classList.contains('workspace-page-open')), false);
      assert.equal(await page.getByRole('dialog', { name: 'Notifications', exact: true }).count(), 0);
    };
    // Folder changes belong to the inbox and must leave it open.
    await openInbox();
    await inbox.getByRole('button', { name: 'Starred', exact: true }).click();
    assert.equal(await inbox.isVisible(), true);
    // Reselecting the dashboard also dismisses notifications.
    await page.getByRole('link', { name: 'Project-X home', exact: true }).click();
    await assertClosed();
    // Main navigation must reveal the chosen page without an extra Back action.
    await openInbox();
    await page.getByRole('button', { name: 'Toggle navigation menu' }).click();
    await page.getByRole('button', { name: role.endsWith('_STUDENT') ? 'My schedule' : 'Scheduling', exact: true }).click();
    await assertClosed();
    await page.getByRole('heading', { name: role === 'COORDINATOR' ? 'Standard schedules' : role.endsWith('_STUDENT') ? 'My timetable' : 'Student schedules', exact: true }).waitFor();
    // Notifications can still be reopened and closed normally after navigation.
    await openInbox();
    await inbox.getByRole('button', { name: 'Back', exact: true }).click();
    await assertClosed();
    assert.deepEqual(errors, [], role);
    await context.close();
    console.log(`Notification navigation passed: ${role}`);
  }
} finally {
  await browser?.close();
  await app.close();
}

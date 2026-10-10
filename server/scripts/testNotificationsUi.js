import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Mocked HTTP only: no MongoDB writes or outgoing email.
const root = fileURLToPath(new URL('../../', import.meta.url));
if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH.');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const { preview } = await import(pathToFileURL(resolve(root, 'client/node_modules/vite/dist/node/index.js')).href);
const app = await preview({ root: resolve(root, 'client'), configFile: false, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}) });
  const base = `http://127.0.0.1:${app.httpServer.address().port}`;
  for (const role of ['NORMAL_STUDENT', 'ADVISING_STUDENT', 'ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
    const context = await browser.newContext({ viewport: { width: role === 'NORMAL_STUDENT' ? 390 : 1440, height: 900 } });
    await context.addInitScript(() => localStorage.setItem('token', 'test-token'));
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    let readAt = null, mode = 'normal', rejectRead = true;
    const notification = () => ({ _id: '64b000000000000000000002', title: 'Schedule ready', message: 'Review your schedule.', createdAt: '2026-10-10T10:00:00Z', readAt });
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      let data = [];
      if (url.pathname === '/api/auth/me') data = { user: { id: '64b000000000000000000001', role, fullName: 'Test Owner', email: role.endsWith('STUDENT') ? 'owner@student.guc.edu.eg' : 'owner@guc.edu.eg' } };
      else if (url.pathname.endsWith('/read')) {
        if (rejectRead) { rejectRead = false; return route.fulfill({ status: 503, json: { message: 'Please retry the update.' } }); }
        readAt = '2026-10-10T11:00:00Z'; data = { notification: notification() };
      } else if (url.pathname === '/api/notifications') {
        if (mode === 'error') return route.fulfill({ status: 503, json: { message: 'Inbox unavailable. Try again.' } });
        const second = url.searchParams.get('page') === '2';
        data = { notifications: mode === 'empty' ? [] : second ? [{ ...notification(), _id: '64b000000000000000000003', title: 'Older update', readAt: '2026-10-09T11:00:00Z' }] : [notification()], hasMore: mode === 'normal' && !second, page: second ? 2 : 1 };
      } else if (url.pathname === '/api/students/me/advisor') data = { advisor: null };
      else if (url.pathname === '/api/advising-students/filters') data = { advisors: [], majors: [], advisingReasons: [], workflowStatuses: [], pendingRequestTypes: [] };
      else if (url.pathname === '/api/admin/students') data = { students: [], facets: {}, total: 0 };
      else if (url.pathname === '/api/advising-students') data = { students: [], total: 0, count: 0 };
      return route.fulfill({ status: 200, json: data });
    });
    await page.goto(base);
    const trigger = page.getByRole('button', { name: 'Notifications', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Notifications', exact: true });
    await dialog.getByText('Schedule ready', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Mark as read' }).click();
    await dialog.getByRole('alert').waitFor();
    await dialog.getByRole('button', { name: 'Mark as read' }).click();
    await dialog.getByText('Read', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Next', exact: true }).click();
    await dialog.getByText('Older update').waitFor();
    await dialog.getByRole('button', { name: 'Previous' }).click();
    await dialog.getByText('Schedule ready', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await trigger.click();
    await dialog.getByText('Read', { exact: true }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Mark as read' }).count(), 0);
    mode = 'empty'; await dialog.getByRole('button', { name: 'Refresh' }).click();
    await dialog.getByText('No notifications', { exact: true }).waitFor();
    mode = 'error'; await dialog.getByRole('button', { name: 'Refresh' }).click();
    await dialog.getByRole('alert').waitFor();
    mode = 'normal'; await dialog.getByRole('button', { name: 'Retry' }).click();
    await dialog.getByText('Schedule ready', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Close notifications' }).click();
    assert.deepEqual(errors, []);
    await context.close();
  }
  console.log('Notification UI passed for all five roles: read/reopen, retry, empty state, pagination and Escape.');
} finally {
  await browser?.close();
  await new Promise((resolve) => app.httpServer.close(resolve));
}

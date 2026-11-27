const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('all roles preview notifications before opening the full inbox', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    for (const role of ['ADMINISTRATOR', 'COORDINATOR', 'ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const user = { id: 'user', _id: 'user', fullName: 'Campus Test', role, major: 'CS', semester: 5, preferences: [], courseRecord: { completed: [], current: [], remaining: [] } };
      const notifications = Array.from({ length: 23 }, (_, i) => ({ _id: String(i + 1).padStart(24, '0'), type: 'GENERAL', title: `Campus update ${i + 1}`, message: 'Your request has an update. Open the full inbox to review all your notifications.', createdAt: '2026-11-27T10:00:00Z', readAt: null }));
      if (role === 'ADMINISTRATOR') Object.assign(notifications[0], { type: 'COURSE_OFFERING_REQUEST', relatedEntityId: 'course-request1' });
      let patches = 0;
      const errors = [];
      await context.addInitScript(() => localStorage.setItem('token', 'notifications-fixture'));
      await context.route('**/api/**', async route => {
        const url = new URL(route.request().url()), p = url.pathname.replace(/^\/api/, '');
        const headers = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,PATCH,OPTIONS' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        let data = [];
        if (p === '/auth/me' || p === '/auth/profile') data = { user };
        else if (p === '/advising-students/me') data = { student: user };
        else if (p === '/dashboard/staff') data = { counts: {}, students: [] };
        else if (p === '/admin/students') data = { students: [], total: 0, facets: {} };
        else if (p === '/students/me/advisor') data = { advisor: null };
        else if (p === '/course-offering-requests/course-request1') data = { request: { id: 'course-request1', courseId: 'course1', course: { code: 'PHYS 202', name: 'Physics II' }, academicTermId: 'term' } };
        else if (p === '/notifications') {
          const page = Number(url.searchParams.get('page') || 1);
          const q = (url.searchParams.get('q') || '').toLowerCase();
          const rows = notifications.filter(item => (url.searchParams.get('readStatus') !== 'unread' || !item.readAt) && (url.searchParams.get('starred') !== 'true' || item.starred) && (!q || item.title.toLowerCase().includes(q) || item.message.toLowerCase().includes(q)));
          data = { notifications: rows.slice((page - 1) * 20, page * 20), unreadCount: notifications.filter(item => !item.readAt).length, total: rows.length, pageSize: 20, hasMore: rows.length > page * 20 };
        } else if (/^\/notifications\/[^/]+\/(read|unread|star)$/.test(p)) {
          patches += 1;
          const item = notifications.find(item => p.includes(item._id));
          if (p.endsWith('/star')) item.starred = route.request().postDataJSON().starred;
          else item.readAt = p.endsWith('/unread') ? null : '2026-11-27T11:00:00Z';
          data = { notification: item };
        }
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('http://localhost:5175/');
      const bell = page.locator('.notification-trigger');
      await page.waitForFunction(() => document.querySelector('.notification-count-badge')?.textContent === '23');
      assert.equal(await bell.locator('.notification-count-badge').innerText(), '23');
      await bell.click();
      const preview = page.getByRole('dialog', { name: 'Notifications', exact: true });
      await preview.getByRole('heading', { name: 'Campus update 1', exact: true }).waitFor();
      assert.equal(await preview.locator('li').count(), 3, role);
      assert.equal(await preview.getByRole('button', { name: /^(Star|Unstar)$/ }).count(), 0, 'Starring belongs only in the full inbox');
      assert.equal(await page.locator('.workspace-page').count(), 0, role);
      assert.equal(patches, 0, 'Opening the preview must not mark notifications read');
      assert.equal(await preview.getByRole('button', { name: 'Create this course offering', exact: true }).count(), 0, 'Course actions belong in the message view');
      await preview.getByRole('button', { name: 'Mark as read', exact: true }).first().click();
      await page.waitForFunction(() => document.querySelector('.notification-trigger').getAttribute('aria-label').includes('22 unread'));
      assert.equal(await bell.locator('.notification-count-badge').innerText(), '22');
      await page.keyboard.press('Escape');
      assert.equal(await preview.count(), 0);
      assert.equal(await bell.evaluate(el => el === document.activeElement), true);
      await bell.click();
      await page.getByRole('heading', { level: 1 }).first().click();
      assert.equal(await preview.count(), 0, 'An outside click closes the dropdown');
      await bell.click();
      await preview.getByRole('button', { name: 'View all', exact: true }).click();
      const inbox = page.getByRole('main', { name: 'Notifications', exact: true });
      await inbox.getByRole('button', { name: 'Open notification: Campus update 20', exact: true }).waitFor();
      assert.equal(await preview.count(), 0);
      assert.equal(await inbox.locator('li').count(), 20);
      const starSecond = () => inbox.getByRole('button', { name: 'Star notification: Campus update 2', exact: true });
      await starSecond().click();
      await inbox.getByRole('button', { name: 'Unstar notification: Campus update 2', exact: true }).waitFor();
      await inbox.getByRole('button', { name: 'Refresh notifications', exact: true }).click();
      await inbox.getByRole('button', { name: 'Unstar notification: Campus update 2', exact: true }).waitFor();
      await inbox.getByRole('button', { name: 'Starred', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.notification-mail-list li').length === 1);
      await inbox.getByRole('button', { name: 'Unstar notification: Campus update 2', exact: true }).click();
      await inbox.getByText('No matching notifications', { exact: true }).waitFor();
      await inbox.getByRole('button', { name: 'Inbox', exact: true }).click();
      await starSecond().click();
      await inbox.getByRole('button', { name: 'Unstar notification: Campus update 2', exact: true }).waitFor();
      await inbox.getByRole('button', { name: 'Mark as read: Campus update 2', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.notification-count-badge')?.textContent === '21');
      await inbox.getByRole('button', { name: 'Mark as unread: Campus update 2', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.notification-count-badge')?.textContent === '22');
      await bell.click();
      await preview.getByRole('heading', { name: 'Campus update 1', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await preview.count(), 0);
      assert.equal(await inbox.isVisible(), true, 'Closing the preview must leave the full inbox open');
      await inbox.getByRole('button', { name: 'Next', exact: true }).click();
      await inbox.getByRole('button', { name: 'Open notification: Campus update 23', exact: true }).waitFor();
      assert.equal(await inbox.locator('li').count(), 3);
      // Search must find a notification on a later page, not only the visible rows.
      const search = inbox.getByRole('searchbox', { name: 'Search notifications', exact: true });
      await search.fill('Campus update 23');
      await page.waitForFunction(() => document.querySelectorAll('.notification-mail-list li').length === 1);
      await inbox.getByRole('button', { name: 'Open notification: Campus update 23', exact: true }).click();
      await inbox.getByRole('heading', { name: 'Campus update 23', exact: true }).waitFor();
      assert.equal(await inbox.locator('.notification-message-body').innerText(), notifications[22].message);
      await inbox.getByRole('button', { name: 'Mark as unread', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.notification-count-badge')?.textContent === '22');
      await inbox.getByRole('button', { name: 'Mark as read', exact: true }).click();
      await inbox.getByRole('button', { name: 'Star', exact: true }).click();
      await inbox.getByRole('button', { name: 'Unstar', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.notification-count-badge')?.textContent === '21');
      await inbox.getByRole('button', { name: 'Back to inbox', exact: true }).click();
      await search.fill('');
      await inbox.getByRole('button', { name: /^Unread/ }).click();
      await page.waitForFunction(() => document.querySelectorAll('.notification-mail-list li').length === 20);
      assert.equal(await inbox.locator('.notification-mail-list li.is-read').count(), 0);
      await inbox.getByRole('button', { name: 'Inbox', exact: true }).click();
      await inbox.getByRole('button', { name: 'Open notification: Campus update 1', exact: true }).waitFor();
      if (process.env.PROJECT_X_SCREENSHOT_DIR && role === 'COORDINATOR') {
        fs.mkdirSync(process.env.PROJECT_X_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'notifications-inbox-desktop.png'), fullPage: true });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.PROJECT_X_SCREENSHOT_DIR && role === 'COORDINATOR') await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'notifications-inbox-mobile.png'), fullPage: true });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await inbox.getByRole('button', { name: 'Back', exact: true }).click();
      // The same header remains available over an existing profile workspace.
      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      await page.getByRole('button', { name: 'My profile', exact: true }).click();
      await page.getByRole('heading', { name: 'My profile', exact: true }).waitFor();
      await bell.click();
      await preview.getByRole('heading', { name: 'Campus update 1', exact: true }).waitFor();
      assert.equal(await page.getByRole('main', { name: 'My profile', exact: true }).isVisible(), true);
      assert.equal(await page.getByRole('main', { name: 'Notifications', exact: true }).count(), 0);
      await page.keyboard.press('Escape');
      assert.equal(await page.getByRole('main', { name: 'My profile', exact: true }).isVisible(), true);
      await page.getByRole('main', { name: 'My profile', exact: true }).getByRole('button', { name: 'Back', exact: true }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      await bell.click();
      await preview.getByRole('heading', { name: 'Campus update 1', exact: true }).waitFor();
      const box = await preview.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, `${role}: preview fits mobile`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.PROJECT_X_SCREENSHOT_DIR && role === 'COORDINATOR') {
        fs.mkdirSync(process.env.PROJECT_X_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'notifications-preview-mobile.png'), fullPage: true });
      }
      if (role === 'COORDINATOR') {
        await page.keyboard.press('Escape');
        notifications.unshift({ ...notifications[0], _id: '000000000000000000000024', title: 'New incoming notification', readAt: null });
        await page.waitForFunction(() => document.querySelector('.notification-count-badge')?.textContent === '22', { }, { timeout: 8000 });
        // Reading the inbox on another device is reflected when this tab regains focus.
        notifications.forEach(item => { item.readAt = '2026-11-27T12:00:00Z'; });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await page.waitForFunction(() => !document.querySelector('.notification-count-badge'));
      }
      if (role === 'ADMINISTRATOR') {
        await preview.getByRole('button', { name: 'View all', exact: true }).click();
        await inbox.getByRole('button', { name: 'Open notification: Campus update 1', exact: true }).click();
        await inbox.getByRole('button', { name: 'Create this course offering', exact: true }).click();
        await page.getByRole('heading', { name: 'Create Course Offering', exact: true }).waitFor();
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

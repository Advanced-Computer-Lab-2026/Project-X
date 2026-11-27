const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('shared focus borders, account actions and dashboard navigation work across roles', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const screenshotDir = process.env.PROJECT_X_SCREENSHOT_DIR;
  if (screenshotDir) fs.mkdirSync(screenshotDir, { recursive: true });
  const checked = [];
  try {
    for (const role of ['ADMINISTRATOR', 'COORDINATOR', 'ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const student = role.endsWith('_STUDENT');
      const user = { id: '000000000000000000000001', _id: '000000000000000000000001', fullName: 'Campus Test', role, email: 'campus@student.guc.edu.eg', studentId: '99-90002', type: role === 'NORMAL_STUDENT' ? 'Normal' : 'Advising', active: true, major: 'CS', semester: 5, preferences: [], courseRecord: { completed: [], current: [], remaining: [] } };
      const term = { _id: '000000000000000000000002', name: 'Winter 2026', termStart: '2026-09-01', termEnd: '2027-01-31' };
      const errors = [];
      await context.addInitScript(() => localStorage.setItem('token', 'shared-controls-fixture'));
      await context.route('**/api/**', async route => {
        const req = route.request(), url = new URL(req.url()), p = url.pathname.replace(/^\/api/, '');
        const headers = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        assert.equal(req.method(), 'GET', `UI check must not mutate data: ${p}`);
        let data = [];
        if (p === '/auth/me' || p === '/auth/profile') data = { user };
        else if (p === '/academic-terms' || p === '/academic-meta/terms') data = [term];
        else if (p === '/notifications') data = { notifications: [], unreadCount: 0, total: 0, hasMore: false };
        else if (p === '/dashboard/staff') data = { counts: {}, students: [] };
        else if (p === '/admin/students') data = { students: [], total: 0, facets: { types: ['Normal', 'Advising'] } };
        else if (p === '/students/me/advisor') data = { advisor: null };
        else if (p === '/advising-students/me') data = { student: user };
        else if (p === '/advising-students/me/wallet') data = { balance: 150, transactions: [] };
        else if (p === '/advising-students/filters') data = { advisors: [], majors: [], advisingReasons: [], workflowStatuses: [], pendingRequestTypes: [] };
        else if (p === '/advising-students') data = { students: [], total: 0 };
        else if (p === '/graduation-plans/submitted') data = { plans: [], total: 0, page: 1, pageSize: 10 };
        else if (p.endsWith('/filter-options')) data = { advisors: [], statuses: [] };
        else if (p.includes('financial-records')) data = { records: [], summary: {} };
        else if (p === '/coordinator/advisors') data = { advisors: [] };
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('http://localhost:5175/');
      await page.locator('.campus-banner').waitFor();

      async function shot(name) { if (screenshotDir) await page.screenshot({ path: path.join(screenshotDir, `${name}.png`), fullPage: true }); }
      async function focusField(field, label) {
        await field.waitFor(); await field.focus();
        const style = await field.evaluate(input => {
          const fieldStyle = getComputedStyle(input);
          const owner = input.closest('.search-input,.removal-request-search,.notification-inbox-search,.filter-select-wrap,.email-input');
          const ownerStyle = owner && getComputedStyle(owner);
          return { outline: fieldStyle.outlineStyle, shadow: fieldStyle.boxShadow, border: fieldStyle.borderTopWidth, ownerOutline: ownerStyle?.outlineStyle, ownerShadow: ownerStyle?.boxShadow };
        });
        assert.equal(style.outline, 'none', `${role}/${label}: no detached field outline`);
        if (style.ownerOutline) {
          assert.equal(style.ownerOutline, 'none', `${role}/${label}: no detached container outline`);
          assert.equal(style.shadow, 'none', `${role}/${label}: no nested shadow`);
          assert.equal(style.border, '0px', `${role}/${label}: no nested border`);
          assert.match(style.ownerShadow, /0px 0px 0px 1px/, `${role}/${label}: visible single focus border`);
        } else assert.match(style.shadow, /0px 0px 0px 1px/, `${role}/${label}: visible single focus border`);
        checked.push(`${role}: ${label}`);
      }
      async function navTo(name, nested = false) {
        const toggle = page.getByRole('button', { name: 'Toggle navigation menu', exact: true });
        if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
        if (nested) {
          const expand = page.getByRole('button', { name: 'Toggle student options', exact: true });
          if (await expand.getAttribute('aria-expanded') !== 'true') await expand.click();
        }
        await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('button', { name, exact: true }).click();
      }
      async function checkBack() {
        const back = page.getByRole('button', { name: 'Back to dashboard', exact: true });
        await back.hover();
        const style = await back.evaluate(button => { const s = getComputedStyle(button); return { radius: parseFloat(s.borderRadius), border: s.borderTopWidth, shadow: s.boxShadow, transform: s.transform }; });
        assert.ok(style.radius >= 8, `${role}: rounded dashboard return`);
        assert.equal(style.border, '1px'); assert.equal(style.shadow, 'none'); assert.equal(style.transform, 'none');
      }

      const shortcut = page.locator('.dashboard-shortcut').first();
      await shortcut.hover();
      const hover = await shortcut.evaluate(button => { const s = getComputedStyle(button); return { radius: parseFloat(s.borderRadius), shadow: s.boxShadow, transform: s.transform }; });
      assert.ok(hover.radius >= 10); assert.equal(hover.transform, 'none'); assert.match(hover.shadow, /inset/);
      if (role === 'ADVISOR') await shot('shared-shortcut-hover');

      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      const menu = page.locator('.account-popover');
      const actions = menu.getByRole('button');
      assert.equal(await menu.getByRole('button', { name: 'Wallet', exact: true }).count(), student ? 1 : 0);
      const shapes = await actions.evaluateAll(buttons => buttons.map(button => { const s = getComputedStyle(button); return { radius: parseFloat(s.borderRadius), border: s.borderTopWidth, height: button.getBoundingClientRect().height, width: button.getBoundingClientRect().width }; }));
      for (const shape of shapes) { assert.ok(shape.radius >= 8); assert.equal(shape.border, '1px'); assert.ok(shape.height >= 40); assert.equal(shape.width, shapes[0].width); }
      if (student) await shot(`shared-account-menu-${role}`);
      await menu.getByRole('button', { name: 'My profile', exact: true }).click();
      await page.getByRole('heading', { name: 'My profile', exact: true }).waitFor();
      if (student) {
        await page.getByRole('button', { name: 'Account menu', exact: true }).click();
        await menu.getByRole('button', { name: 'Wallet', exact: true }).click();
        await page.getByText('No wallet transactions', { exact: true }).waitFor();
        assert.equal(await page.getByRole('main', { name: 'My profile', exact: true }).count(), 0, 'Wallet navigation closes profile page');
        await checkBack();
        await page.getByRole('button', { name: 'Back to dashboard', exact: true }).click();
        await navTo('Academic history');
        await page.locator('.academic-record-term-select select').waitFor();
        await focusField(page.locator('.academic-record-term-select select'), 'academic history term');
        await checkBack();
        await shot(`shared-academic-term-${role}`);
      } else {
        await page.getByRole('main', { name: 'My profile', exact: true }).getByRole('button', { name: 'Back', exact: true }).click();
        await navTo('Students');
        await focusField(page.getByLabel('Search students', { exact: true }), 'student directory search');
        await focusField(page.getByLabel('Target academic term', { exact: true }), 'directory term');
        await checkBack();
        await navTo('Advising students', true);
        if (role === 'COORDINATOR') await page.getByRole('button', { name: 'Advising workflows', exact: true }).click();
        await focusField(page.getByLabel('Search advising students', { exact: true }), 'advising search');
        if (role === 'ADVISOR') await shot('shared-advising-search-focus');
        if (role !== 'ADMINISTRATOR') {
          for (const [tab, selector] of [
            ['Slot-change requests', '.slot-request-search input'],
            ['Course removal requests', '.removal-request-search input'],
            ['Extra-hours requests', '.extra-hours-toolbar .slot-request-search input'],
            ...(role === 'COORDINATOR' ? [['Submitted graduation plans', '.submitted-graduation-plans .search-input input'], ['Financial records', 'input[aria-label="Search extra-hours financial records"]']] : []),
          ]) {
            await page.getByRole('tab', { name: tab, exact: true }).click();
            await focusField(page.locator(selector), tab);
          }
        }
        if (role === 'ADMINISTRATOR') {
          await navTo('Offerings');
          await focusField(page.getByLabel('Search course offerings', { exact: true }), 'offering search');
        }
        if (role !== 'ADVISOR') {
          await navTo('Academic');
          await page.getByRole('button', { name: 'Course catalogue', exact: true }).click();
          await focusField(page.getByLabel('Search courses', { exact: true }), 'catalogue search');
        }
      }
      const toggle = page.getByRole('button', { name: 'Toggle navigation menu', exact: true });
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      assert.equal(await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('button', { name: 'Wallet', exact: true }).count(), 0);
      await page.getByRole('button', { name: 'Close navigation menu', exact: true }).click();
      await page.locator('.notification-trigger').click();
      await page.getByRole('dialog', { name: 'Notifications', exact: true }).getByRole('button', { name: 'View all', exact: true }).click();
      await focusField(page.getByRole('searchbox', { name: 'Search notifications', exact: true }), 'notification inbox search');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      const box = await menu.boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 390);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (role === 'NORMAL_STUDENT') await shot('shared-account-menu-mobile');
      assert.deepEqual(errors, [], role);
      await context.close();
    }
    assert.ok(checked.length >= 22);
    console.log(`Verified ${checked.length} search/dropdown focus states across five roles.`);
  } finally { await browser.close(); }
});

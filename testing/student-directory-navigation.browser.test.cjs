const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('staff Students navigation shows both types and a styled dashboard return above the banner', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const user = { id: 'staff', _id: 'staff', fullName: 'Campus Tester', role };
      const students = ['Normal', 'Advising'].map((type, i) => ({ id: String(i + 1).padStart(24, '0'), fullName: `${type} Test Student`, studentId: `99-1000${i}`, email: `student${i}@student.guc.edu.eg`, type, major: 'CS', semester: 5, accountStatus: 'ACTIVE', workflowStatus: 'Not Started', lastUpdated: '2026-11-27T10:00:00Z', advisor: null }));
      const listQueries = [], errors = [];
      await context.addInitScript(() => localStorage.setItem('token', 'directory-fixture'));
      await context.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname.replace(/^\/api/, '');
        const headers = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        let data = [];
        if (p === '/auth/me') data = { user };
        else if (p === '/dashboard/staff') data = { counts: {}, students: [] };
        else if (p === '/notifications') data = { notifications: [], unreadCount: 0 };
        else if (p === '/admin/students') {
          listQueries.push(url.searchParams.get('type'));
          const rows = students.filter(student => !url.searchParams.get('type') || student.type === url.searchParams.get('type'));
          data = { students: rows, total: rows.length, facets: { types: ['Advising', 'Normal'], advisors: [], majors: ['CS'], semesters: [5], workflowStatuses: ['Not Started'], accountStatuses: ['ACTIVE'] } };
        }
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('http://localhost:5175/');
      async function openStudents() {
        await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
        await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('button', { name: 'Students', exact: true }).click();
        await page.getByRole('heading', { name: 'Student directory.', exact: true }).waitFor();
        await page.locator('.student-directory-table tbody tr').filter({ hasText: 'Advising Test Student' }).waitFor();
        assert.equal(await page.locator('.student-directory-table tbody tr').count(), 2);
        assert.equal(listQueries.at(-1), null, `${role}: no forced type filter`);
      }
      await openStudents();
      const back = page.getByRole('button', { name: 'Back to dashboard', exact: true });
      assert.equal(await back.evaluate(button => getComputedStyle(button).borderTopStyle), 'solid');
      assert.ok(await back.evaluate(button => parseFloat(getComputedStyle(button).borderRadius) >= 7));
      const buttonBox = await back.boundingBox(), banner = await page.locator('.campus-banner').boundingBox();
      assert.ok(banner.y - (buttonBox.y + buttonBox.height) >= 23, 'Desktop banner has breathing room below the button');
      if (await page.getByRole('button', { name: 'Filters', exact: true }).isVisible()) await page.getByRole('button', { name: 'Filters', exact: true }).click();
      if (role === 'COORDINATOR') {
        await page.getByRole('button', { name: /^Filter(?: \d+)?$/ }).click();
        await page.getByRole('menuitem', { name: 'Student type', exact: true }).click();
        await page.getByRole('menuitemradio', { name: 'Normal', exact: true }).click();
      } else await page.getByLabel('Filter by type').selectOption('Normal');
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 1 && document.querySelector('.student-directory-table tbody')?.textContent.includes('Normal Test Student'));
      assert.equal(listQueries.at(-1), 'Normal');
      if (role === 'COORDINATOR') {
        await page.getByRole('button', { name: /^Filter(?: \d+)?$/ }).click();
        await page.getByRole('menuitem', { name: 'Student type', exact: true }).click();
        await page.getByRole('menuitemradio', { name: 'Advising', exact: true }).click();
      }
      else await page.getByLabel('Filter by type').selectOption('Advising');
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 1 && document.querySelector('.student-directory-table tbody')?.textContent.includes('Advising Test Student'));
      await back.click();
      await openStudents();
      if (process.env.PROJECT_X_SCREENSHOT_DIR && role === 'ADVISOR') {
        fs.mkdirSync(process.env.PROJECT_X_SCREENSHOT_DIR, { recursive: true });
        await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'advisor-students-directory-desktop.png'), fullPage: true });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      const mobileButton = await back.boundingBox(), mobileBanner = await page.locator('.campus-banner').boundingBox();
      assert.ok(mobileBanner.y - (mobileButton.y + mobileButton.height) >= 19);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.PROJECT_X_SCREENSHOT_DIR && role === 'ADVISOR') await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'advisor-students-directory-mobile.png'), fullPage: true });
      await back.click();
      assert.equal(await page.getByRole('navigation', { name: 'Page navigation', exact: true }).count(), 0);
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('Coordinator Filter button opens categories then options, supports combined filters and keeps other roles unchanged', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const out = process.env.PROJECT_X_SCREENSHOT_DIR;
  if (out) fs.mkdirSync(out, { recursive: true });
  const people = [
    ['Mira Salim', 'Normal', 'CS', 6, 'ACTIVE'], ['Adam Hany', 'Advising', 'DMET', 5, 'ACTIVE'],
    ['Hana Mostafa', 'Advising', 'CS', 7, 'ACTIVE'], ['Omar Mohamed', 'Normal', 'CS', 7, 'INACTIVE'],
  ].map(([fullName, type, major, semester, accountStatus], i) => ({ id: String(100 + i).padStart(24, '0'), fullName, type, major, semester, accountStatus, studentId: `64-1000${i}`, email: fullName.toLowerCase().replace(' ', '.') + '@student.guc.edu.eg', advisor: null, workflowStatus: type === 'Advising' ? 'Draft' : 'Not Started', standing: 'Good Academic Standing', blockingStep: '', lastUpdated: '2026-11-27T10:00:00Z' }));
  try {
    for (const role of ['COORDINATOR', 'ADMINISTRATOR', 'ADVISOR']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const errors = [], queries = [];
      let detailReads = 0;
      await context.addInitScript(() => localStorage.setItem('token', 'coordinator-style-fixture'));
      await context.route('**/api/**', async route => {
        const req = route.request(), url = new URL(req.url()), p = url.pathname.replace(/^\/api/, '');
        const headers = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        assert.equal(req.method(), 'GET');
        let data = [];
        if (p === '/auth/me') data = { user: { id: 'staff', fullName: 'Campus Coordinator', role } };
        else if (p === '/academic-terms') data = [{ _id: '000000000000000000000010', name: 'Winter 2026', termStart: '2026-09-01', termEnd: '2027-01-31' }];
        else if (p === '/notifications') data = { notifications: [], unreadCount: 0 };
        else if (p === '/dashboard/staff') data = { counts: {}, students: [] };
        else if (p === '/coordinator/advisors') data = { advisors: [] };
        else if (p.startsWith('/admin/students/')) { detailReads += 1; data = { student: people.find(person => person.id === p.split('/').at(-1)), history: [] }; }
        else if (p === '/admin/students') {
          const q = Object.fromEntries(url.searchParams); queries.push(q);
          const rows = people.filter(person => (!q.q || [person.fullName, person.studentId, person.email].some(value => value.toLowerCase().includes(q.q.toLowerCase()))) && ['type', 'major', 'semester', 'accountStatus', 'workflowStatus'].every(key => !q[key] || String(person[key]) === q[key]));
          data = { students: rows, total: rows.length, facets: { types: ['Normal', 'Advising'], advisors: [], majors: ['CS', 'DMET'], semesters: Array.from({ length: 20 }, (_, i) => i + 1), workflowStatuses: ['Draft', 'Not Started', 'Schedule Assigned'], accountStatuses: ['ACTIVE', 'INACTIVE'], standings: ['Good Academic Standing'], blockingSteps: [] } };
        }
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('http://localhost:5175/');
      await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
      await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('button', { name: 'Students', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 4);
      assert.equal(await page.locator('.coordinator-filter-sidebar').count(), 0);
      assert.equal(await page.locator('.filterbar .filter-select-wrap').count(), role === 'COORDINATOR' ? 0 : 5);
      assert.equal(await page.locator('.coordinator-student-directory').count(), role === 'COORDINATOR' ? 1 : 0);
      if (role !== 'COORDINATOR') { await context.close(); continue; }
      const directory = page.locator('.coordinator-student-directory');
      async function screenshot(name, locator = directory) { if (out) await locator.screenshot({ path: path.join(out, name + '.png') }); }
      assert.equal(await directory.locator('.filter-select-wrap').first().evaluate(element => getComputedStyle(element).borderRadius), '5px', 'Header term control remains unchanged');
      const filterButton = directory.getByRole('button', { name: /^Filter(?: \d+)?$/ });
      assert.equal(await filterButton.getAttribute('aria-expanded'), 'false');
      async function checkToolbarAlignment() {
        const searchBox = await page.getByLabel('Search students', { exact: true }).boundingBox();
        const filterBox = await filterButton.boundingBox();
        const countBox = await directory.locator('.results-count').boundingBox();
        const centers = [searchBox, filterBox, countBox].map(box => box.y + box.height / 2);
        assert.ok(Math.max(...centers) - Math.min(...centers) < 2, 'Search, Filter and count stay on the same line');
      }
      await checkToolbarAlignment();
      const initialFilterBox = await filterButton.boundingBox();
      const initialCountBox = await directory.locator('.results-count').boundingBox();
      const toolbarBox = await directory.locator('.directory-toolbar').boundingBox();
      assert.ok(initialFilterBox.x + initialFilterBox.width < initialCountBox.x, 'Filter sits before the results count');
      assert.ok(initialFilterBox.x > toolbarBox.x + toolbarBox.width / 2, 'Filter stays on the right side of the toolbar');
      assert.ok(toolbarBox.x + toolbarBox.width - initialCountBox.x - initialCountBox.width < 40, 'Results count stays at the right edge');

      assert.equal(await page.getByRole('menu', { name: 'Filter categories', exact: true }).count(), 0);
      async function chooseFilter(key, label, value) {
        await filterButton.click();
        await page.getByRole('menu', { name: 'Filter categories', exact: true }).getByRole('menuitem', { name: label, exact: true }).click();
        const option = key === 'accountStatus' ? ({ ACTIVE: 'Active', INACTIVE: 'Inactive' }[value] || value) : value;
        await page.getByRole('menu', { name: label + ' options', exact: true }).getByRole('menuitemradio', { name: option, exact: true }).click();
      }
      await filterButton.click();
      const categories = page.getByRole('menu', { name: 'Filter categories', exact: true });
      await categories.getByRole('menuitem', { name: 'Major', exact: true }).hover();
      assert.equal(await page.getByRole('menu', { name: 'Major options', exact: true }).count(), 0, 'Options open on click, not hover');
      await screenshot('coordinator-filter-categories', categories);
      await categories.getByRole('menuitem', { name: 'Major', exact: true }).click();
      const majorOptions = page.getByRole('menu', { name: 'Major options', exact: true });
      await majorOptions.getByRole('menuitemradio', { name: 'CS', exact: true }).waitFor();
      await screenshot('coordinator-filter-major-options', majorOptions);
      await majorOptions.getByRole('menuitem', { name: 'Back to filter categories', exact: true }).click();
      await categories.waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await filterButton.evaluate(button => button === document.activeElement), true);
      await screenshot('coordinator-filters-restyled');
      const searchBox = await page.getByLabel('Search students', { exact: true }).boundingBox();
      assert.ok(searchBox.width <= 461, 'Search does not stretch across the toolbar');
      assert.equal(await directory.locator('.row-open').count(), 0, 'Redundant row arrows removed');
      assert.equal(await directory.locator('thead th').count(), 8);
      const backStyle = await page.getByRole('button', { name: 'Back to dashboard', exact: true }).evaluate(button => { const s = getComputedStyle(button); return { radius: s.borderRadius, font: s.fontSize, padding: s.padding, height: s.minHeight }; });
      await directory.locator('tbody tr').first().click();
      await page.getByRole('heading', { name: 'Mira Salim', exact: true }).waitFor();
      const recordToolbar = page.locator('.student-record-toolbar');
      const returnButton = recordToolbar.getByRole('button', { name: 'Student directory', exact: true });
      const returnBox = await returnButton.boundingBox(), contextBox = await recordToolbar.locator(':scope>div').boundingBox();
      assert.ok(returnBox.x < contextBox.x, 'Return action is on the left of the record header');
      assert.equal(await recordToolbar.locator(':scope>:first-child').getAttribute('class'), await returnButton.getAttribute('class'));
      const returnStyle = await returnButton.evaluate(button => { const s = getComputedStyle(button); return { radius: s.borderRadius, font: s.fontSize, padding: s.padding, height: s.minHeight }; });
      assert.deepEqual(returnStyle, backStyle, 'Return action shares the dashboard button style');
      await screenshot('student-record-left-return', page.locator('.student-record'));
      await returnButton.click();
      await directory.locator('.student-name-link').first().focus();
      await page.keyboard.press('Enter');
      await page.getByRole('heading', { name: 'Mira Salim', exact: true }).waitFor();
      assert.equal(detailReads, 2, 'Keyboard activation opens the record once');
      await returnButton.click();

      const search = page.getByLabel('Search students', { exact: true });
      await search.fill('hana');
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 1);
      assert.equal(queries.at(-1).q, 'hana');
      await directory.getByRole('button', { name: 'Clear all', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 4);
      await chooseFilter('type', 'Student type', 'Advising');
      await chooseFilter('major', 'Major', 'CS');
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 1);
      assert.equal(queries.at(-1).type, 'Advising'); assert.equal(queries.at(-1).major, 'CS');
      await checkToolbarAlignment();
      await directory.getByRole('button', { name: 'Clear all', exact: true }).click();
      await chooseFilter('accountStatus', 'Account status', 'INACTIVE');
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 1);
      assert.equal(queries.at(-1).accountStatus, 'INACTIVE');
      await screenshot('coordinator-filters-restyled-expanded');
      await chooseFilter('major', 'Major', 'CS');
      const removed = page.waitForResponse(response => response.url().includes('/admin/students?') && !new URL(response.url()).searchParams.has('major'));
      await page.getByRole('button', { name: 'Remove Major filter', exact: true }).click();
      await removed;
      assert.equal(queries.at(-1).accountStatus, 'INACTIVE');
      assert.equal(queries.at(-1).major, undefined);
      await directory.getByRole('button', { name: 'Clear all', exact: true }).click();
      await filterButton.click();
      await categories.getByRole('menuitem', { name: 'Semester', exact: true }).click();
      const semesterOptions = page.getByRole('menu', { name: 'Semester options', exact: true });
      await semesterOptions.getByRole('menuitem', { name: 'Next options page', exact: true }).click();
      await semesterOptions.getByRole('menuitemradio', { name: '9', exact: true }).click();
      await page.getByText('No students match these filters', { exact: true }).waitFor();
      await directory.getByRole('button', { name: 'Clear all', exact: true }).click();
      await filterButton.focus(); await page.keyboard.press('Enter');
      await categories.getByRole('menuitem', { name: 'Major', exact: true }).focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 3);
      assert.equal(queries.at(-1).major, 'CS');
      await directory.getByRole('button', { name: 'Clear all', exact: true }).click();
      await page.getByRole('button', { name: 'Toggle dark mode', exact: true }).click();
      await filterButton.click();
      await screenshot('coordinator-filters-restyled-dark');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Toggle dark mode', exact: true }).click();
      await page.setViewportSize({ width: 390, height: 844 });
      await chooseFilter('type', 'Student type', 'Normal');
      await checkToolbarAlignment();
      await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 2);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await filterButton.click();
      const mobileMenu = await categories.boundingBox();
      assert.ok(mobileMenu.x >= 0 && mobileMenu.x + mobileMenu.width <= 390);
      assert.ok(mobileMenu.y >= 0 && mobileMenu.y + mobileMenu.height <= 844);
      await screenshot('coordinator-filters-restyled-mobile', categories);
      await page.getByRole('heading', { name: 'Student directory.', exact: true }).click();
      assert.equal(await categories.count(), 0, 'Outside click closes the menu');
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

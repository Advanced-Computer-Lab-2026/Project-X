const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('shared category filters preserve page queries, role boundaries and compact layout', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const out = process.env.PROJECT_X_SCREENSHOT_DIR;
  if (out) fs.mkdirSync(out, { recursive: true });
  try {
    for (const role of process.env.PROJECT_X_FILTER_ROLES?.split(',') || ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const student = { id: 'student1', _id: 'student1', studentId: '99-10001', fullName: 'Mira Campus', email: 'mira@student.guc.edu.eg', type: 'Advising', major: 'CS', semester: 5, accountStatus: 'ACTIVE', active: true, workflowStatus: 'Not Started', lastUpdated: '2026-11-27T10:00:00Z', updatedAt: '2026-11-27T10:00:00Z', advisor: null, advisingReason: 'Failed courses', pendingRequestType: 'None', preferences: [], courseRecord: { completed: [], current: [], remaining: [] } };
      const user = { ...student, id: 'user', _id: 'user', fullName: 'Campus Tester', role };
      const term = { _id: 'term1', id: 'term1', name: 'Winter 2026', termStart: '2026-10-01', termEnd: '2027-01-31' };
      const staff = [{ _id: 'advisor1', id: 'advisor1', fullName: 'Dr Noura', email: 'noura@guc.edu.eg', role: 'ADVISOR', accountStatus: 'ACTIVE' }, { _id: 'coordinator1', id: 'coordinator1', fullName: 'Coordinator Test', email: 'coordinator@guc.edu.eg', role: 'COORDINATOR', accountStatus: 'ACTIVE' }];
      const courses = [{ _id: 'course1', code: 'CSEN 501', name: 'Computer Science', type: 'core', major: 'CS', recommendedSemester: 5, creditHours: 4, prerequisites: [], curriculumPlacements: [{ scope: 'CS', semester: 5 }] }, { _id: 'course2', code: 'DMET 502', name: 'Graphics', type: 'elective', major: 'DMET', recommendedSemester: 7, creditHours: 4, prerequisites: [], curriculumPlacements: [{ scope: 'DMET', semester: 7 }] }];
      const queries = [], errors = [];
      await context.addInitScript(() => localStorage.setItem('token', 'filter-fixture'));
      await context.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname.replace(/^\/api/, '');
        const headers = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,OPTIONS' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        assert.equal(request.method(), 'GET', 'Filter interactions never mutate data');
        queries.push(url);
        let data = [];
        if (p === '/auth/me' || p === '/auth/profile') data = { user };
        else if (p === '/dashboard/staff') data = { counts: {}, students: [] };
        else if (p === '/notifications') data = { notifications: [], unreadCount: 0 };
        else if (p === '/academic-terms' || p === '/academic-meta/terms') data = [term];
        else if (p === '/courses' || p === '/academic-meta/courses') data = courses;
        else if (p === '/academic-meta/staff') data = staff;
        else if (p === '/admin/staff') data = { staff: staff.filter(item => !url.searchParams.get('role') || item.role === url.searchParams.get('role')) };
        else if (p === '/admin/students') {
          const rows = [student, { ...student, id: 'student2', _id: 'student2', type: 'Normal', fullName: 'Normal Campus' }].filter(item => !url.searchParams.get('type') || item.type === url.searchParams.get('type'));
          data = { students: rows, total: rows.length, facets: { types: ['Normal', 'Advising'], advisors: [{ id: 'advisor1', fullName: 'Dr Noura' }], majors: ['CS', 'DMET'], semesters: Array.from({ length: 20 }, (_, i) => i + 1), workflowStatuses: ['Not Started', 'Schedule Assigned'], accountStatuses: ['ACTIVE', 'INACTIVE'], standings: ['Probation'], blockingSteps: [] } };
        } else if (p === '/advising-students/filters') data = { advisors: staff.slice(0, 1), majors: ['CS', 'DMET'], advisingReasons: ['Failed courses'], workflowStatuses: ['Not Started'], pendingRequestTypes: ['None', 'Slot change'] };
        else if (p === '/advising-students') data = { students: [student], count: 1, total: 1 };
        else if (p === '/advising-students/slot-change-requests' || p === '/advising-students/extra-hours-requests') data = { requests: [] };
        else if (p === '/advising-students/advising-requests') data = [];
        else if (p === '/advising-students/extra-hours-financial-records') data = { records: [], summary: { totalCount: 0, totalAmount: 0, paidAmount: 0, deferredAmount: 0, reversedAmount: 0 } };
        else if (p === '/graduation-plans/submitted/filter-options') data = { statuses: ['Submitted'], advisors: staff.slice(0, 1) };
        else if (p === '/graduation-plans/submitted') data = { plans: [], total: 0 };
        else if (p.endsWith('/transcript')) data = { student: user, years: ['2026-2027', '2025-2026'], records: [{ _id: 'record1', courseCode: 'CSEN 501', courseName: 'Computer Science', academicYear: '2026-2027', term: 'Winter', status: 'passed', creditHours: 4, grade: 'A' }, { _id: 'record2', courseCode: 'DMET 502', courseName: 'Graphics', academicYear: '2025-2026', term: 'Winter', status: 'passed', creditHours: 4, grade: 'B' }] };
        else if (p === '/advising-students/me') data = { student: user };
        else if (p === '/students/me/advisor') data = { advisor: null };
        else if (p === '/offerings') data = courses.map((course, i) => ({ _id: 'offering' + i, course, academicTerm: term, status: 'Open', scheduleSlots: [], eligibleMajors: [course.major], eligibleSemesters: [course.recommendedSemester], instructors: [], capacity: 60 }));
        await route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.goto('http://localhost:5175/');
      async function nav(name) {
        await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
        if (name === 'Advising students' && await page.getByRole('button', { name: 'Toggle student options', exact: true }).getAttribute('aria-expanded') !== 'true') await page.getByRole('button', { name: 'Toggle student options', exact: true }).click();
        await page.getByRole('navigation', { name: 'Main navigation', exact: true }).getByRole('button', { name, exact: true }).click();
      }
      const toolbar = () => page.locator('.filter-toolbar').filter({ visible: true }).first();
      async function filter(category, option) {
        await toolbar().getByRole('button', { name: /^Filter(?: \d+)?$/ }).click();
        await page.getByRole('menu', { name: 'Filter categories', exact: true }).getByRole('menuitem', { name: category, exact: true }).click();
        await page.getByRole('menu', { name: category + ' options', exact: true }).getByRole('menuitemradio', { name: option, exact: true }).click();
      }
      async function inputFilter(category, value) {
        await toolbar().getByRole('button', { name: /^Filter(?: \d+)?$/ }).click();
        await page.getByRole('menu', { name: 'Filter categories', exact: true }).getByRole('menuitem', { name: category, exact: true }).click();
        const dialog = page.getByRole('dialog', { name: category + ' options', exact: true });
        await dialog.getByLabel(category, { exact: true }).fill(value);
        await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
      }
      async function requested(endpoint, key, value) {
        await page.waitForFunction(() => !document.querySelector('.page-filter-menu'));
        for (let i = 0; i < 50; i++) {
          const last = queries.filter(url => url.pathname === '/api' + endpoint).at(-1);
          if (last?.searchParams.get(key) === value) return;
          await new Promise(resolve => setTimeout(resolve, 30));
        }
        assert.fail(role + ': missing query ' + endpoint + ' ' + key + '=' + value);
      }
      async function checkLayout() {
        const bar = toolbar(), filterBox = await bar.locator('.page-filter-trigger').boundingBox(), count = await bar.locator('.results-count').boundingBox();
        assert.ok(filterBox.x + filterBox.width <= count.x + 1, 'Filter before total');
        assert.ok(Math.abs(filterBox.y + filterBox.height / 2 - count.y - count.height / 2) < 2, 'Same row');
        const search = bar.locator('.search-input');
        if (await search.count()) assert.ok((await search.boundingBox()).width <= 461, 'Compact search');
        assert.equal(await page.locator('.filterbar:visible').count(), 0, 'No redundant expanded filter strip');
      }
      if (['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR'].includes(role)) {
        await nav('Students'); await toolbar().waitFor();
        await filter('Student type', 'Normal'); await requested('/admin/students', 'type', 'Normal');
        await page.waitForFunction(() => document.querySelectorAll('.student-directory-table tbody tr').length === 1);
        await checkLayout();
        await toolbar().getByRole('button', { name: 'Remove Student type filter', exact: true }).click();
        await requested('/admin/students', 'type', null);
        if (role !== 'ADMINISTRATOR') {
          if (role === 'COORDINATOR') await page.getByRole('button', { name: 'Advising workflows', exact: true }).click();
          else await nav('Advising students');
          await filter('Major', 'CS'); await requested('/advising-students', 'major', 'CS');
          await checkLayout();
          const tabs = page.getByRole('tablist', { name: 'Advising workspaces', exact: true });
          await tabs.getByRole('tab', { name: 'Slot-change requests', exact: true }).click();
          await filter('Request status', 'Pending'); await requested('/advising-students/slot-change-requests', 'status', 'Pending');
          await inputFilter('Course code', 'CSEN 501'); await requested('/advising-students/slot-change-requests', 'courseCode', 'CSEN 501');
          await inputFilter('Submitted from', '2026-11-01'); await requested('/advising-students/slot-change-requests', 'submittedFrom', '2026-11-01');
          await checkLayout();
          await toolbar().getByRole('button', { name: 'Clear all', exact: true }).click();
          await requested('/advising-students/slot-change-requests', 'status', null);
          await tabs.getByRole('tab', { name: 'Course removal requests', exact: true }).click();
          await filter('Request status', 'Approved'); await requested('/advising-students/advising-requests', 'status', 'Approved');
          await inputFilter('Submitted to', '2026-11-27'); await requested('/advising-students/advising-requests', 'submittedTo', '2026-11-27');
          await toolbar().getByRole('button', { name: /^Filter(?: \d+)?$/ }).click();
          assert.equal(await page.getByRole('menuitem', { name: 'Submitting Advisor', exact: true }).count(), role === 'COORDINATOR' ? 1 : 0);
          await page.keyboard.press('Escape');
          await checkLayout();
          await tabs.getByRole('tab', { name: 'Extra-hours requests', exact: true }).click();
          await filter('Review status', 'Rejected'); await requested('/advising-students/extra-hours-requests', 'decision', 'Rejected');
          await filter('Settlement option', 'Wallet'); await requested('/advising-students/extra-hours-requests', 'settlementOption', 'Wallet');
          await checkLayout();
          if (role === 'COORDINATOR') {
            await tabs.getByRole('tab', { name: 'Submitted graduation plans', exact: true }).click();
            await filter('Submitting Advisor', 'Dr Noura | noura@guc.edu.eg'); await requested('/graduation-plans/submitted', 'advisorId', 'advisor1');
            await inputFilter('Submitted from', '2026-11-02'); await requested('/graduation-plans/submitted', 'submittedFrom', '2026-11-02');
            await tabs.getByRole('tab', { name: 'Extra credit hours financial records', exact: true }).click();
            await filter('Financial status', 'Paid'); await requested('/advising-students/extra-hours-financial-records', 'status', 'SUCCEEDED');
            await inputFilter('To date', '2026-11-27'); await requested('/advising-students/extra-hours-financial-records', 'dateTo', '2026-11-27');
            await checkLayout();
            if (out) await toolbar().screenshot({ path: path.join(out, 'shared-financial-filters.png') });
          }
        } else {
          await nav('Offerings'); await filter('Status', 'Draft (Unpublished)'); await requested('/offerings', 'status', 'Draft');
          await filter('Academic term', 'Winter 2026'); await requested('/offerings', 'termId', 'term1');
          await page.getByRole('button', { name: 'Publish Term', exact: true }).waitFor();
          await checkLayout();
          if (out) await toolbar().screenshot({ path: path.join(out, 'shared-offering-filters.png') });
          await nav('Staff'); await filter('Role', 'Advisor'); await requested('/admin/staff', 'role', 'ADVISOR');
          await checkLayout();
          await nav('Academic'); await page.getByRole('button', { name: 'Course catalogue', exact: true }).click();
          await filter('Course type', 'elective');
          await page.waitForFunction(() => document.querySelectorAll('.catalogue-table tbody tr').length === 1);
          assert.ok((await page.locator('.catalogue-table tbody').textContent()).includes('DMET 502'));
          await checkLayout();
          await toolbar().getByRole('button', { name: 'Clear all', exact: true }).click();
          await page.waitForFunction(() => document.querySelectorAll('.catalogue-table tbody tr').length === 2);
        }
      } else {
        await nav('Transcript');
        await filter('Academic year', '2025-2026 Academic Year');
        await page.waitForFunction(() => document.querySelector('.transcript-heading')?.textContent.includes('2025-2026'));
        assert.ok((await page.locator('.student-table tbody').allTextContents()).join(' ').includes('Graphics'));
        await checkLayout();
        await toolbar().getByRole('button', { name: 'Clear all', exact: true }).click();
        await page.waitForFunction(() => document.querySelector('.transcript-heading')?.textContent.includes('2026-2027'));
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await toolbar().getByRole('button', { name: /^Filter(?: \d+)?$/ }).click();
      const menuBox = await page.getByRole('menu', { name: 'Filter categories', exact: true }).boundingBox();
      assert.ok(menuBox.x >= 0 && menuBox.x + menuBox.width <= 390 && menuBox.y >= 0 && menuBox.y + menuBox.height <= 844, 'Menu stays in viewport');
      await page.keyboard.press('Escape');
      const overflow = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('body *')].filter(element => { const box = element.getBoundingClientRect(); return box.width && box.right > innerWidth + 1 && getComputedStyle(element).position !== 'fixed' && !element.closest('.filter-toolbar,.student-table-wrap,.nav-drawer'); }).slice(0, 12).map(element => [element.tagName, element.className]) }));
      if (out) await page.screenshot({ path: path.join(out, 'shared-filters-' + role + '-mobile.png'), fullPage: true });
      assert.ok(overflow.scroll <= overflow.width, role + ': no page overflow: ' + JSON.stringify(overflow));
      assert.deepEqual(errors, [], role + ': no browser errors');
      await context.close();
    }
  } finally { await browser.close(); }
});

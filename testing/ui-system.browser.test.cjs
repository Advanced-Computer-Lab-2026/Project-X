const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('role navigation, pages, pagination, schedule hierarchy and responsive layout', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL || 'chrome' });
  const term = { _id: 'term', id: 'term', name: 'Winter 2026', termStart: '2026-09-01', termEnd: '2027-01-31', swapDeadline: '2026-12-20', advisingDeadline: '2026-12-20' };
  const courses = Array.from({ length: 23 }, (_, i) => ({ _id: `course${i}`, code: `CSEN${101+i}`, name: `Course ${i+1}`, courseCode: `CSEN${101+i}`, courseName: `Course ${i+1}`, creditHours: 3, prerequisites: [] }));
  const slots = ['Lecture','Tutorial','Lab'].map((type,i) => ({ slotId: `${i}`, _id: `${i}`, courseCode: 'CSEN101', courseName: 'Computer science', type, day: ['Sunday','Monday','Tuesday'][i], period: 1, startTime: '08:15', endTime: '09:45', location: 'H1', capacity: 60, enrolledCount: 0 }));
  const offerings = courses.map((course,i) => ({ _id: `offering${i}`, course, academicTerm: term, status: 'Open', capacity: 60, enrolledCount: 0, scheduleSlots: slots }));
  const out = process.env.PROJECT_X_SCREENSHOT_DIR;
  if (out) fs.mkdirSync(out, { recursive: true });
  try {
    for (const role of ['NORMAL_STUDENT','ADVISING_STUDENT','ADMINISTRATOR','COORDINATOR','ADVISOR']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const user = { id: 'user', _id: 'user', role, fullName: 'Campus Test', email: 'test@student.guc.edu.eg', studentId: '99-10001', type: role === 'NORMAL_STUDENT' ? 'Normal' : 'Advising', active: true, major: 'CS', semester: 3, standing: 'Good Academic Standing', completedHours: 36, preferences: [], courseRecord: { completed: courses, current: courses.slice(0,3), remaining: courses } };
      const schedule = { student: user, academicTerm: { termId: 'term', name: term.name }, group: { name: '3' }, status: 'Processed', complete: true, schedule: slots, registeredCourses: courses.slice(0,3), totalCreditHours: 9, validationIssues: [] };
      const errors = [];
      await context.addInitScript(() => localStorage.setItem('token', 'ui-fixture-only'));
      await context.route('**/api/**', async route => {
        const url = new URL(route.request().url()), p = url.pathname.replace(/^\/api/, '');
        let data;
        const cors = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        if (p === '/auth/me' || p === '/auth/profile') data = { user };
        else if (p === '/academic-terms') data = [term];
        else if (p === '/dashboard/staff') data = { scope: role === 'ADVISOR' ? 'assigned' : 'registry', counts: { students: 120, activeStudents: 105, staff: 12, draftOfferings: 8, normalStudents: 90, advisingStudents: 30, unassignedAdvising: 4, activeAdvisors: 6, assignedStudents: 7, activeAssigned: 6, pendingSlots: 2, pendingExceptions: 3 }, students: [{ id: 'assigned1', studentId: '99-10101', fullName: 'Assigned Student', type: 'Advising', major: 'CS', semester: 5, accountStatus: 'ACTIVE' }] };
        else if (p === '/scheduling/my/schedule' || p === '/scheduling/my/processed-schedule') data = schedule;
        else if (p === '/scheduling/my/swap-destinations') data = { academicTerm: { name: term.name }, currentGroup: { groupNumber: '3', name: 'Current' }, registeredCourseCodes: ['CSEN101'], eligibleDestinationGroups: [], currentSchedule: schedule };
        else if (p === '/scheduling/my/open-swap-requests') data = { requests: Array.from({ length: 12 }, (_,i) => ({ requestId: `req${i}`, currentGroup: { groupNumber: '4', name: 'Other' }, desiredGroups: [{ groupNumber: '3' }], currentSchedule: schedule })) };
        else if (p === '/scheduling/my/swap-requests') data = [];
        else if (p === '/admin/students') data = { students: [], total: 0, facets: {} };
        else if (p === '/students/me/advisor') data = { advisor: null };
        else if (p === '/advising-students/me') data = { student: user };
        else if (p === '/advising-students/assigned1') data = { student: { ...user, _id: 'assigned1', fullName: 'Assigned Student', type: 'Advising', workflowStatus: 'Draft', updatedAt: '2026-11-25T08:00:00Z' } };
        else if (p === '/advising-students/me/wallet') data = { balance: 0, transactions: [] };
        else if (p === '/advising-students/me/transcript') data = { years: [], records: [] };
        else if (p === '/offerings') data = offerings;
        else if (p === '/academic-meta/courses') data = courses;
        else if (p === '/academic-meta/terms') data = [term];
        else if (p === '/academic-meta/staff') data = [{ _id: 'staff1', fullName: 'First Instructor', role: 'COORDINATOR' }, { _id: 'staff2', fullName: 'Second Instructor', role: 'COORDINATOR' }];
        else if (p === '/offerings/german/prepare') data = { createdCount: 4 };
        else if (p === '/calendar/status') data = { connected: false };
        else if (p === '/notifications') data = { notifications: [], hasMore: false };
        else return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { message: `No fixture: ${p}` } }), headers: { 'Access-Control-Allow-Origin': '*' } });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }), headers: cors });
      });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(process.env.PROJECT_X_BASE_URL || 'http://localhost:5175/');
      try { await page.locator('.campus-banner h1').waitFor(); }
      catch (error) { console.log({ role, errors, body: (await page.locator('body').innerText()).slice(0,1800) }); throw error; }
      if (role.endsWith('_STUDENT')) {
        await page.locator('.academic-facts').getByText('99-10001', { exact: true }).waitFor();
        assert.equal(await page.locator('.dashboard-deadlines li').count(), 1);
        assert.equal(await page.getByLabel('Academic term', { exact: true }).inputValue(), '');
        const academicHeading = await page.locator('.dashboard-academic h2').boundingBox();
        const termHeading = await page.locator('.dashboard-term h2').boundingBox();
        assert.ok(Math.abs(academicHeading.y - termHeading.y) < 2);
        const shortcuts = await page.getByRole('navigation', { name: 'Student shortcuts', exact: true }).boundingBox();
        assert.ok(termHeading.x < academicHeading.x);
        assert.ok(Math.abs(shortcuts.x - termHeading.x) < 2);
        await page.getByLabel('Academic term', { exact: true }).selectOption('term');
        await page.locator('.dashboard-registration').getByText('Processed', { exact: true }).waitFor();
        await page.getByLabel('Academic term', { exact: true }).selectOption('');
        for (const shortcut of ['My schedule', 'Academic history', role === 'ADVISING_STUDENT' ? 'Scheduling preferences' : 'Transcript']) {
          await page.getByRole('navigation', { name: 'Student shortcuts', exact: true }).getByRole('button', { name: shortcut, exact: true }).click();
          await page.getByRole('button', { name: 'Back to dashboard', exact: true }).click();
          await page.locator('.academic-facts').getByText('99-10001', { exact: true }).waitFor();
        }
      } else {
        await page.locator('.staff-student-preview').getByText('Assigned Student', { exact: true }).waitFor();
        assert.equal(await page.locator('.staff-dashboard-metrics>div').count(), 4);
        if (role === 'ADVISOR') {
          assert.ok((await page.locator('.staff-dashboard-metrics').innerText()).includes('Assigned advising students'));
          assert.ok(!(await page.locator('.staff-dashboard-metrics').innerText()).includes('Draft offerings'));
          await page.locator('.staff-student-preview button').first().click();
          await page.getByRole('heading', { name: 'Assigned Student.', exact: true }).waitFor();
          await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
          await page.locator('.staff-student-preview').getByText('Assigned Student', { exact: true }).waitFor();
        }
      }
      if (out) await page.screenshot({ path: path.join(out, `ui-${role}-dashboard-desktop.png`), fullPage: true });
      assert.equal(await page.locator('.header-actions .identity-profile-trigger').count(), 0);
      await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
      await page.getByRole('button', { name: 'Keep navigation visible', exact: true }).click();
      assert.equal(await page.locator('.nav-drawer').getAttribute('aria-hidden'), 'false');
      assert.equal(await page.locator('.nav-drawer').evaluate(el => el.getBoundingClientRect().x), 0);
      const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
      if (role.endsWith('_STUDENT')) {
        assert.equal(await nav.getByRole('button', { name: 'Offerings', exact: true }).count(), 0);
        await nav.getByRole('button', { name: 'Academic history', exact: true }).click();
        await page.getByRole('navigation', { name: 'Course history', exact: true }).waitFor();
        assert.equal(await page.getByRole('tablist', { name: 'My academic record sections' }).count(), 0);
        await page.getByRole('button', { name: /^Completed courses 23$/ }).click();
        assert.equal(await page.locator('tbody tr').count(), 10);
        await page.getByRole('button', { name: 'Next table page', exact: true }).click();
        assert.equal(await page.locator('tbody tr').count(), 10);
        await nav.getByRole('button', { name: 'My schedule', exact: true }).click();
        await page.getByLabel('Academic term', { exact: true }).selectOption('term');
        await page.getByRole('table', { name: 'Weekly calendar', exact: true }).waitFor();
        assert.equal(await page.locator('.schedule-slot.slot-lecture').count(), 1);
        assert.equal(await page.locator('.schedule-slot.slot-tutorial').count(), 1);
        assert.equal(await page.locator('.schedule-slot.slot-lab').count(), 1);
        const calendar = await page.getByRole('heading', { name: 'Weekly calendar', exact: true }).boundingBox();
        const details = await page.getByRole('heading', { name: 'Registered courses', exact: true }).boundingBox();
        assert.ok(calendar.y < details.y);
        if (out) await page.screenshot({ path: path.join(out, `ui-${role}-desktop.png`), fullPage: true });
        if (role === 'NORMAL_STUDENT') {
          await page.getByRole('button', { name: 'Swap destination groups', exact: true }).click();
          await page.getByRole('button', { name: 'Eligible requests', exact: true }).click();
          await page.getByRole('table', { name: 'Eligible swap requests', exact: true }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'View complete timetable', exact: true }).count(), 5);
          assert.equal(await page.getByRole('table', { name: 'Weekly calendar', exact: true }).count(), 0);
          await page.getByRole('button', { name: 'View complete timetable', exact: true }).first().click();
          await page.getByRole('table', { name: 'Weekly calendar', exact: true }).waitFor();
        }
      } else {
        assert.equal(await nav.getByRole('button', { name: 'Academic history', exact: true }).count(), 0);
        if (role === 'ADMINISTRATOR') {
          await nav.getByRole('button', { name: 'Offerings', exact: true }).click();
          await page.getByRole('button', { name: 'Slots (3)', exact: true }).first().waitFor();
          assert.equal(await page.locator('tbody tr').count(), 10);
          assert.equal(await page.getByText(/assigned slots/).count(), 0);
          if (out) await page.screenshot({ path: path.join(out, 'ui-offerings-desktop.png'), fullPage: true });
          await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
          await page.locator('.workspace-page .offering-form').waitFor();
          const coordinator = await page.getByLabel('Course Coordinator', { exact: true }).boundingBox();
          assert.ok(coordinator.width < 500);
          const instructors = page.getByRole('button', { name: 'Other Instructors', exact: true });
          const instructorBox = await instructors.boundingBox();
          const assistants = await page.getByLabel('Teaching Assistants (comma separated)', { exact: true }).boundingBox();
          const names = await page.getByLabel('Additional instructor names (comma separated)', { exact: true }).boundingBox();
          assert.ok(Math.abs(instructorBox.width - coordinator.width) < 1);
          assert.ok(Math.abs(instructorBox.height - coordinator.height) < 1);
          assert.ok(Math.abs(assistants.width - names.width) < 1);
          assert.ok(Math.abs(assistants.height - names.height) < 1);
          await instructors.click();
          await page.getByRole('checkbox', { name: 'First Instructor', exact: true }).check();
          await page.getByRole('checkbox', { name: 'Second Instructor', exact: true }).check();
          await page.keyboard.press('Escape');
          assert.equal(await instructors.getAttribute('aria-expanded'), 'false');
          assert.match(await instructors.innerText(), /First Instructor, Second Instructor/);
          let savedInstructors;
          await page.route('**/api/offerings/*/status', route => {
            const payload = route.request().postDataJSON();
            savedInstructors = payload.instructors;
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { ...offerings[0], ...payload } }) });
          });
          await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
          await page.getByRole('button', { name: 'Edit', exact: true }).first().waitFor();
          assert.deepEqual(savedInstructors, ['staff1', 'staff2']);
          await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
          await instructors.click();
          await page.getByRole('checkbox', { name: 'First Instructor', exact: true }).uncheck();
          await page.getByRole('checkbox', { name: 'Second Instructor', exact: true }).uncheck();
          await page.keyboard.press('Escape');
          await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
          await page.getByRole('button', { name: 'Edit', exact: true }).first().waitFor();
          assert.deepEqual(savedInstructors, []);
          await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
          await page.locator('.workspace-page .offering-form').waitFor();
          assert.equal(await page.locator('.workspace-page [role=dialog]').count(), 0);
          assert.equal(await page.locator('.modal-backdrop').count(), 0);
          if (out) await page.screenshot({ path: path.join(out, 'ui-offering-form-desktop.png'), fullPage: true });
          await page.getByRole('button', { name: 'Course offerings', exact: true }).click();
          await page.getByRole('button', { name: 'Prepare German courses', exact: true }).click();
          await page.getByRole('heading', { name: 'Prepare German courses', exact: true }).waitFor();
          await page.getByLabel('Academic term', { exact: true }).selectOption('term');
          await page.getByLabel('Capacity per new offering', { exact: true }).fill('45');
          await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        }
      }
      await page.getByRole('button', { name: 'Account menu', exact: true }).click();
      await page.getByRole('button', { name: 'My profile', exact: true }).click();
      await page.getByRole('heading', { name: 'My profile', exact: true }).waitFor();
      assert.equal(await page.locator('.workspace-page [role=dialog]').count(), 0);
      await page.getByRole('button', { name: 'Close my profile', exact: true }).click();
      await page.getByRole('button', { name: 'Toggle dark mode', exact: true }).click();
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
      await nav.getByRole('button', { name: role.endsWith('_STUDENT') ? 'Dashboard' : 'Overview', exact: true }).click();
      if (out) await page.screenshot({ path: path.join(out, `ui-${role}-mobile.png`), fullPage: true });
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); }
});

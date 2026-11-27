const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('Advisor discovers, creates and follows removal requests; Coordinator alone can decide', { skip: !chromium }, async () => {
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const student = { _id: '000000000000000000000001', studentId: '63-20101', fullName: 'Nour Ashraf', type: 'Advising', major: 'CS', semester: 5, email: 'nour@student.guc.edu.eg', gpa: 2.1, standing: 'Good Academic Standing' };
  const term = { _id: '000000000000000000000002', name: 'Winter 2026' };
  const evidence = { completedHours: 157, failedCourseCount: 1, latestAttempt: { status: 'failed', term: 'Winter', academicYear: '2025-2026', grade: 'F' }, makeupAttempts: [] };
  const candidate = { _id: 'record', courseCode: 'CSEN 403', courseName: 'Concepts of Programming Languages', creditHours: 4, status: 'failed', grade: 'F', term: 'Winter', academicYear: '2025-2026', evidence, reasons: [{ category: 'Deferral (Completed > 157 Credit Hours)', issue: { message: 'This deferral requires more than 157 completed hours; the student has 157.' } }] };
  const secondCandidate = { ...candidate, _id: 'record2', courseCode: 'CSEN 405', courseName: 'Database Systems' };
  const queue = [], submitted = [], decisions = [], errors = [];
  try {
    for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR', 'ADVISING_STUDENT']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
      const user = { id: 'staff', _id: 'staff', fullName: 'Evaluation Staff', role, major: 'CS', semester: 5, preferences: [], courseRecord: { completed: [], current: [], remaining: [] } };
      await context.addInitScript(() => localStorage.setItem('token', 'mandatory-removal-fixture'));
      await context.route('**/api/**', async route => {
        const request = route.request(), url = new URL(request.url()), p = url.pathname.replace(/^\/api/, '');
        const headers = { 'Access-Control-Allow-Origin': 'http://localhost:5175', 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization,content-type,accept', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
        if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        let data = [], status = 200, error;
        if (p === '/auth/me' || p === '/auth/profile') data = { user };
        else if (p === '/academic-terms') data = [term];
        else if (p === '/notifications') data = { notifications: [], unreadCount: 0 };
        else if (p === '/dashboard/staff') data = { counts: {}, students: [] };
        else if (p === '/admin/students') data = { students: [], total: 0, facets: {} };
        else if (p === '/advising-students/me') data = { student: user };
        else if (p === '/advising-students/filters') data = { advisors: [], majors: [], advisingReasons: [], workflowStatuses: [], pendingRequestTypes: [] };
        else if (p === '/advising-students') data = { students: [], total: 0 };
        else if (p.startsWith('/advising-schedules/') && p.endsWith('/summary')) data = { advisingReasons: ['Failed courses'], academicTerm: term, allowance: { allowedHours: 24, selectedHours: 4, remainingHours: 20, approvedExtraHours: 0 }, scheduleStatus: { workflowStatus: 'Not Started', hasDraft: false }, bachelorProject: { eligible: false, reason: 'Outstanding courses.' }, extraHoursRequests: [] };
        else if (/\/advising-requests\/student\/.+\/context$/.test(p)) {
          if (p.includes('99-99999')) { status = 403; error = { message: 'This student is not assigned to you.', hint: 'Use the ID of one of your assigned advising students.' }; }
          else data = { student, candidates: p.includes('88-88888') ? [] : [{ ...candidate, pending: queue.some(item => item.status === 'Pending') }, secondCandidate], evidence };
        } else if (p === '/advising-students/advising-requests') {
          if (request.method() === 'POST') {
            submitted.push(request.postDataJSON());
            const item = { _id: 'request1', ...submitted.at(-1), student, requestedBy: { _id: 'staff', fullName: 'Assigned Advisor', email: 'advisor@guc.edu.eg' }, academicTerm: term, status: 'Pending', removalEvidence: evidence, courseName: candidate.courseName, createdAt: '2026-11-27T10:00:00Z' };
            queue.push(item); data = item; status = 201;
          } else data = queue.filter(item => !url.searchParams.get('q') || item.student.fullName.toLowerCase().includes(url.searchParams.get('q').toLowerCase()));
        } else if (p === '/advising-students/advising-requests/request1') data = { ...queue[0], unprocessedDrafts: [{ termName: term.name, status: 'Draft' }] };
        else if (p === '/advising-students/advising-requests/request1/decision') { const decision = request.postDataJSON(); decisions.push(decision); Object.assign(queue[0], { status: decision.decision, responseNote: decision.responseNote }); data = queue[0]; }
        else if (p.endsWith('/mandatory-candidates')) data = { candidates: [secondCandidate], count: 1, totalCreditHours: 4 };
        else if (p === `/advising-students/${student.studentId}`) data = { student: { ...student, advisor: { _id: 'staff', fullName: 'Assigned Advisor' }, active: true, completedHours: 157, workflowStatus: 'Not Started', preferences: [], courseRecord: { completed: [], current: [], remaining: [{ ...candidate, prerequisites: [], mandatoryRemoval: queue[0]?.status === 'Approved' ? { reasonCategory: queue[0].reasonCategory, responseNote: queue[0].responseNote, academicTerm: term, respondedAt: '2026-11-27' } : null }] } } };
        await route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(error ? { success: false, error } : { success: true, data }) });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(`${role}: ${error.message}`));
      await page.goto('http://localhost:5175/');
      await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
      const nav = page.getByRole('navigation', { name: 'Main navigation', exact: true });
      if (!['ADVISOR', 'COORDINATOR'].includes(role)) {
        if (role === 'ADMINISTRATOR') await nav.getByRole('button', { name: 'Students', exact: true }).click();
        assert.equal(await nav.getByRole('button', { name: 'Course removal requests', exact: true }).count(), 0);
        await context.close(); continue;
      }
      await nav.getByRole('button', { name: 'Students', exact: true }).click();
      assert.equal(await nav.getByRole('button', { name: 'Course removal requests', exact: true }).count(), 0);
      if (role === 'COORDINATOR') await page.getByRole('button', { name: 'Advising workflows', exact: true }).click();
      else {
        await page.getByRole('button', { name: 'Toggle navigation menu', exact: true }).click();
        if (await page.getByRole('button', { name: 'Toggle student options', exact: true }).getAttribute('aria-expanded') !== 'true') await page.getByRole('button', { name: 'Toggle student options', exact: true }).click();
        await nav.getByRole('button', { name: 'Advising students', exact: true }).click();
      }
      await page.getByRole('tab', { name: 'Course removal requests', exact: true }).click();
      await page.getByRole('heading', { name: 'Mandatory course removal requests', exact: true }).waitFor();
      if (role === 'ADVISOR') {
        await page.getByRole('button', { name: 'Request course removal', exact: true }).first().click();
        const form = page.getByRole('main', { name: 'Request course removal', exact: true });
        await form.getByRole('heading', { name: 'Request course removal', exact: true }).waitFor();
        assert.equal(await page.getByRole('dialog').count(), 0, 'Request form is a full page');
        assert.equal(await form.getByLabel('Mandatory course', { exact: true }).count(), 0, 'No unsolicited student or course list before lookup');
        await form.getByLabel('Student ID', { exact: true }).fill('99-99999');
        await form.getByRole('button', { name: 'Find student', exact: true }).click();
        await form.getByRole('alert').filter({ hasText: 'not assigned' }).waitFor();
        await form.getByLabel('Student ID', { exact: true }).fill('88-88888');
        await form.getByRole('button', { name: 'Find student', exact: true }).click();
        await form.getByText('This student has no mandatory courses available for removal.', { exact: true }).waitFor();
        await form.getByLabel('Student ID', { exact: true }).fill('63-20101');
        await form.getByRole('button', { name: 'Find student', exact: true }).click();
        await form.locator('select').first().waitFor();
        await form.getByLabel('Mandatory course', { exact: true }).selectOption('CSEN 403');
        assert.equal(await form.getByLabel('Academic term', { exact: true }).inputValue(), '', 'No automatic academic term');
        await form.getByLabel('Academic term', { exact: true }).selectOption(term._id);
        await form.getByLabel('Reason category', { exact: true }).locator('option:disabled[value="Deferral (Completed > 157 Credit Hours)"]').waitFor({ state: 'attached' });
        await form.getByLabel('Reason category', { exact: true }).selectOption('Incorrect Mandatory Designation (First Makeup Eligibility)');
        await form.getByLabel('Academic justification', { exact: true }).fill('Student is eligible for the first makeup. Please remove the mandatory scheduling obligation.');
        await page.setViewportSize({ width: 390, height: 844 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Form fits mobile');
        if (process.env.PROJECT_X_SCREENSHOT_DIR) {
          fs.mkdirSync(process.env.PROJECT_X_SCREENSHOT_DIR, { recursive: true });
          await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'mandatory-removal-form-mobile.png'), fullPage: true });
        }
        await page.setViewportSize({ width: 1440, height: 1000 });
        if (process.env.PROJECT_X_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.PROJECT_X_SCREENSHOT_DIR, 'mandatory-removal-form-desktop.png'), fullPage: true });
        await form.getByRole('button', { name: 'Submit for Coordinator review', exact: true }).click();
        await page.getByText('Removal request submitted for Coordinator review.', { exact: true }).waitFor();
        assert.equal(submitted.length, 1);
        assert.equal(submitted[0].studentId, student._id);
        assert.equal(submitted[0].academicTermId, term._id);
        await page.getByRole('button', { name: /Nour Ashraf/ }).click();
        const details = page.getByRole('main', { name: 'Mandatory course removal details', exact: true });
        await details.getByRole('heading', { name: 'Advisor justification', exact: true }).waitFor();
        assert.equal(await details.getByRole('button', { name: 'Approve removal', exact: true }).count(), 0);
        await details.getByText('Completed hours at submission', { exact: true }).waitFor();
        await details.getByRole('button', { name: 'Open student record', exact: false }).click();
        await page.getByRole('button', { name: 'Request removal', exact: true }).click();
        const shortcut = page.getByRole('main', { name: 'Request course removal', exact: true });
        await page.waitForFunction(() => document.querySelector('select[aria-label="Mandatory course"]')?.value === 'CSEN 405');
        assert.equal(await shortcut.getByLabel('Student ID', { exact: true }).inputValue(), student.studentId);
        assert.equal(await shortcut.getByLabel('Academic term', { exact: true }).inputValue(), term._id, 'Student-record shortcut preserves its current term context');
        await shortcut.getByRole('button', { name: 'Cancel', exact: true }).click();
      } else {
        assert.equal(await page.getByRole('button', { name: 'Request course removal', exact: true }).count(), 0);
        await page.getByRole('button', { name: /Nour Ashraf/ }).click();
        const details = page.getByRole('main', { name: 'Mandatory course removal details', exact: true });
        await details.getByLabel(/Response note/).fill('Approved after checking the makeup evidence.');
        await details.getByRole('button', { name: 'Approve removal', exact: true }).click();
        await page.getByText('Request approved for CSEN 403.', { exact: true }).waitFor();
        assert.deepEqual(decisions, [{ decision: 'Approved', responseNote: 'Approved after checking the makeup evidence.' }]);
        await page.getByRole('button', { name: /Open removal request details for Nour Ashraf/ }).click();
        await details.getByRole('button', { name: 'Open student record', exact: false }).click();
        await page.getByRole('tab', { name: 'Academic history', exact: true }).click();
        await page.getByRole('button', { name: /Remaining courses/ }).click();
        await page.getByText('Mandatory removal approved', { exact: true }).click();
        await page.getByText('Coordinator response: Approved after checking the makeup evidence.', { exact: true }).waitFor();
        await page.getByText('The course remains a graduation requirement until completed.', { exact: true }).waitFor();
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const { preview } = await import(pathToFileURL(resolve(root, 'client/node_modules/vite/dist/node/index.js')).href);
const app = await preview({ root: resolve(root, 'client'), configFile: false, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}) });
  for (const role of ['ADMINISTRATOR', 'COORDINATOR', 'ADVISOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    const context = await browser.newContext(); await context.addInitScript(() => localStorage.setItem('token', 'test'));
    const page = await context.newPage(); const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    const terms = [], courses = []; let writes = 0;
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname, method = route.request().method();
      let data = [];
      if (path === '/api/auth/me') data = { user: { id: '64b000000000000000000001', fullName: 'Test User', role, email: role.endsWith('STUDENT') ? 'owner@student.guc.edu.eg' : 'owner@guc.edu.eg' } };
      else if (path === '/api/offerings') { assert.ok(new URL(route.request().url()).searchParams.has('termId')); data = [{ _id: '64b000000000000000000004', course: { code: 'CSEN999', name: 'Test Course' } }]; }
      else if (path === '/api/scheduling/templates') { assert.equal(method, 'POST'); assert.equal(route.request().postDataJSON().offerings.length, 1); data = { message: 'Created.', template: { _id: '64b000000000000000000005' } }; }
      else if (path === '/api/scheduling/assign') { assert.ok(['POST','PUT'].includes(method)); assert.equal(route.request().postDataJSON().studentId, '64-1001'); data = { message: 'Assigned.' }; }
      else if (path.endsWith('/weekly-schedule')) data = { schedule: [{ courseCode: 'CSEN999', day: 'Monday', period: 1 }] };
      else if (path.endsWith('/registered-courses')) data = { totalCreditHours: 4, registeredCourses: [{ courseCode: 'CSEN999', courseName: 'Test Course', creditHours: 4 }] };
      else if (path.endsWith('/swap-destinations')) data = { eligibleDestinationGroups: [] };
      else if (path.includes('/course/CSEN999')) data = { course: { code: 'CSEN999', name: 'Test Course' }, offering: { scheduleSlots: [] } };
      else if (path === '/api/academic-terms') {
        if (method === 'POST') { assert.equal(role, 'ADMINISTRATOR'); writes++; const record = { ...route.request().postDataJSON(), _id: '64b000000000000000000002' }; terms.push(record); data = record; }
        else data = terms;
      } else if (path === '/api/courses') {
        if (method === 'POST') { assert.equal(role, 'ADMINISTRATOR'); writes++; const record = { ...route.request().postDataJSON(), _id: '64b000000000000000000003' }; courses.push(record); data = record; }
        else data = courses;
      } else if (path === '/api/admin/students') data = { students: [], total: 0, facets: {} };
      else if (path === '/api/advising-students/filters') data = { advisors: [], majors: [], advisingReasons: [], workflowStatuses: [], pendingRequestTypes: [] };
      else if (path === '/api/advising-students') data = { students: [], count: 0 };
      else if (path === '/api/students/me/advisor') data = { advisor: null };
      await route.fulfill({ json: data });
    });
    await page.goto(`http://127.0.0.1:${app.httpServer.address().port}`);
    await page.getByRole('button', { name: 'Notifications', exact: true }).waitFor();
    const burger = page.getByRole('button', { name: 'Toggle navigation menu' });
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    const openNav = async () => { if (await burger.isVisible() && !(await nav.isVisible())) await burger.click(); };
    if (['ADMINISTRATOR', 'COORDINATOR'].includes(role)) {
      await openNav();
      await nav.getByRole('button', { name: 'Overview', exact: true }).click();
      await page.getByRole('button', { name: 'Open student directory' }).waitFor();
      await nav.getByRole('button', { name: 'Academic', exact: true }).click();
      await page.getByRole('heading', { name: 'Academic terms.' }).waitFor();
      if (role === 'ADMINISTRATOR') {
        await page.getByRole('button', { name: 'Create term', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Academic term' });
        await dialog.getByLabel('Term name').fill('Test Winter');
        for (const [label, date] of [['Term start','2026-10-01'], ['Term end','2027-02-28'], ['Teaching start','2026-10-02'], ['Teaching end','2027-01-30'], ['Advising deadline','2026-10-15'], ['Whole-schedule swap deadline','2026-10-16']]) await dialog.getByLabel(label, { exact: true }).fill(date);
        await dialog.getByRole('button', { name: 'Create academic term', exact: true }).click();
        await page.getByText('Test Winter', { exact: true }).waitFor();
      } else assert.equal(await page.getByRole('button', { name: 'Create term', exact: true }).count(), 0);
      await page.getByRole('button', { name: 'Course catalogue', exact: true }).click();
      if (role === 'ADMINISTRATOR') {
        await page.getByRole('button', { name: 'Add course', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Course', exact: true });
        for (const [label, value] of [['Course code','CSEN999'], ['Course name','Test Course'], ['Credit hours','4'], ['Faculty / major','CS'], ['Recommended semester','6'], ['Offering season','Winter']]) await dialog.getByLabel(label, { exact: true }).fill(value);
        await dialog.getByLabel('Course type').selectOption('core');
        await dialog.getByRole('button', { name: 'Add course', exact: true }).click();
        await page.getByText('Test Course', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Import CSV' }).click();
        await page.getByRole('dialog', { name: 'Import courses' }).locator('input[type=file]').setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from('bad\nvalue') });
        await page.getByText(/Missing required columns/).waitFor();
        await page.getByRole('dialog', { name: 'Import courses' }).getByRole('button', { name: 'Cancel' }).click();
        assert.equal(writes, 2);
      } else assert.equal(await page.getByRole('button', { name: 'Add course', exact: true }).count(), 0);
      await openNav(); await nav.getByRole('button', { name: 'Students', exact: true }).click();
      await page.getByRole('heading', { name: 'Student directory.' }).waitFor();
    } else assert.equal(await nav.getByRole('button', { name: 'Academic', exact: true }).count(), 0);
    if (['ADMINISTRATOR','COORDINATOR','ADVISOR'].includes(role)) {
      await openNav(); await nav.getByRole('button', { name: 'Advising', exact: true }).click();
      await page.getByRole('heading', { name: 'Advising students.' }).waitFor();
    }
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const box = await page.getByRole('button', { name: 'Log out', exact: true }).boundingBox();
      assert.ok(box && box.x >= 0 && box.x + box.width <= width, 'Logout must remain within the viewport');
    }
    if (['ADMINISTRATOR', 'COORDINATOR'].includes(role)) {
      await openNav(); await nav.getByRole('button', { name: 'Staff', exact: true }).click();
      await page.getByRole('heading', { name: 'Staff directory.' }).waitFor();
      if (!terms.length) terms.push({ _id: '64b000000000000000000002', name: 'Test Winter' });
      await openNav(); await nav.getByRole('button', { name: 'Scheduling', exact: true }).click();
      await page.getByRole('heading', { name: 'Schedule management.' }).waitFor();
      await page.getByLabel('Academic term', { exact: true }).selectOption('64b000000000000000000002');
      await page.getByLabel('Template name', { exact: true }).fill('Group A');
      await page.getByRole('checkbox').check();
      await page.getByRole('button', { name: 'Create template', exact: true }).click();
      await page.getByText(/Created. Template reference/).waitFor();
      await page.getByLabel('Student ID', { exact: true }).fill('64-1001');
      await page.getByRole('button', { name: 'Assign schedule', exact: true }).click();
      await page.getByText('Assigned.', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'View schedule details', exact: true }).click();
      await page.getByRole('heading', { name: 'Weekly schedule', exact: true }).waitFor();
      await page.getByRole('button', { name: 'CSEN999 · Test Course', exact: true }).click();
      await page.getByRole('heading', { name: 'CSEN999 · Test Course', exact: true }).waitFor();
      assert.equal(await nav.getByRole('button', { name: 'Advisors', exact: true }).count(), role === 'COORDINATOR' ? 1 : 0);
    }
    assert.deepEqual(errors, []); await context.close();
  }
  console.log('Academic integration UI passed: role navigation, term/course creation, CSV validation, existing Students and Advising screens.');
} finally { await browser?.close(); await new Promise((resolve) => app.httpServer.close(resolve)); }

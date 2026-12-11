const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('FR34–39 support destination previews, anonymous completion, history, withdrawal and retry', { skip: !chromium }, async () => {
  const courses = ['CSEN701', 'CSEN702'].map(courseCode => ({ courseCode, courseName: courseCode, creditHours: 4 }));
  const schedule = courses.flatMap((course, n) => ['Lecture', 'Tutorial', 'Lab'].map((type, index) => ({ ...course, type,
    slotId: `${course.courseCode}-${type}`, day: ['Sunday', 'Monday', 'Tuesday'][index], period: n + 1,
    startTime: n ? '10:00' : '08:15', endTime: n ? '11:30' : '09:45', location: `${course.courseCode}-${type}-Room` })));
  schedule.push({ ...courses[0], slotId: 'early-lab', type: 'Lab', meetingNumber: 2, day: 'Thursday',
    startTime: '07:00', endTime: '08:00', location: 'Early Lab' });
  const own = { student: { studentId: '90-10703', fullName: 'Test Student' }, academicTerm: { termId: 'term', name: 'Test Term' },
    group: { name: '2' }, status: 'Processed', complete: true, registeredCourses: courses, totalCreditHours: 8, schedule, validationIssues: [] };
  const destination = { templateId: 'group3', name: 'cs whatever', groupNumber: '3', sameTimetable: false, registeredCourses: courses, schedule };
  const secondDestination = { ...destination, templateId: 'group4', name: 'Fourth group', groupNumber: '4' };
  const mockApi = `
    const own = ${JSON.stringify(own)};
    const destination = ${JSON.stringify(destination)};
    const secondDestination = ${JSON.stringify(secondDestination)};
    const origin = { templateId: 'group2', groupNumber: '2', name: 'Original group' };
    const desired = { templateId: 'group3', groupNumber: '3', name: 'cs whatever' };
    const secondDesired = { templateId: 'group4', groupNumber: '4', name: 'Fourth group' };
    const swap = { requestId: 'example-swap', currentGroup: origin, currentSchedule: own, desiredGroups: [desired, secondDesired], status: 'Open' };
    window.testRequests = [];
    export const getAcademicTerms = async () => [{ id: 'term', name: 'Test Term' }, { id: 'other', name: 'Other Term' }];
    export async function request(url, options = {}) {
      window.testRequests.push({ url, method: options.method || 'GET', body: options.body });
      const term = new URLSearchParams(url.split('?')[1]).get('termId');
      if (url.startsWith('/scheduling/my/swap-destinations?')) {
        if (window.destinationMode === 'error') { const e = new Error('Could not load destination groups.'); e.hint = 'Retry the request.'; throw e; }
        return { academicTerm: { name: term === 'term' ? 'Test Term' : 'Other Term' }, currentGroup: window.completed ? origin : window.viewer ? desired : origin,
          currentSchedule: term === 'term' ? own : null, registeredCourseCodes: ['CSEN701','CSEN702'],
          eligibleDestinationGroups: term === 'term' ? [destination, secondDestination] : [], count: term === 'term' ? 2 : 0 };
      }
      if (url.startsWith('/scheduling/my/schedule?')) return own;
      if (url.startsWith('/calendar/status')) return { connected: false };
      if (url.startsWith('/scheduling/my/open-swap-requests?')) {
        if (window.destinationMode === 'error') { const error = new Error('Could not load eligible requests.'); throw error; }
        return { requests: term === 'term' && window.viewer && !window.completed ? [swap] : [] };
      }
      if (url.startsWith('/scheduling/my/swap-requests?')) {
        if (term !== 'term') return [];
        if (window.viewer) return window.completed ? [{ ...swap, submittedByViewer: false, status: 'Completed', completedByGroup: desired }] : [];
        return window.ownerStatus ? [{ ...swap, submittedByViewer: true, status: window.ownerStatus }] : [];
      }
      if (url === '/scheduling/my/swap-requests' && options.method === 'POST') {
        window.ownerStatus = 'Open';
        return { request: { ...swap, submittedByViewer: true } };
      }
      if (url.endsWith('/withdraw')) { window.ownerStatus = 'Withdrawn'; return { status: 'Withdrawn' }; }
      if (url.endsWith('/complete')) { window.completed = true; return { status: 'Completed' }; }
      throw Error('Unexpected request: ' + url);
    }`;
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import { createRoot } from 'react-dom/client'; import ProcessedSchedule from './src/scheduling/ProcessedSchedule.jsx'; createRoot(document.getElementById('root')).render(<ProcessedSchedule/>);", resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-api-and-user', setup(build) {
      build.onResolve({ filter: /(?:api|useAuth)\.js$/ }, args => {
        if (path.resolve(path.dirname(args.importer), args.path) === path.resolve(__dirname, '../client/src/advising/api.js')) return;
        return { path: args.path, namespace: 'fixture' };
      });
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path.includes('useAuth')
        ? "export const useAuth = () => ({ user: { id: 'student', role: window.testRole || 'NORMAL_STUDENT' } });" : mockApi }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const css = ['styles.css', 'ui-system.css', 'table-fit.css', 'scheduling/schedule.css'].map(file => fs.readFileSync(path.resolve(__dirname, '../client/src', file), 'utf8')).join('\n').replace(/@import\s+url\([^)]*\)\s*;/g, '');
    await page.setContent(`<style>${css}</style><div class="app"><div id="root"></div></div>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'Swap destination groups', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Choose an academic term to view eligible swap' }).waitFor();
    assert.equal(await page.getByLabel('Academic term', { exact: true }).inputValue(), '');
    assert.deepEqual(await page.evaluate(() => window.testRequests), []);
    await page.getByLabel('Academic term', { exact: true }).selectOption('term');
    const view = page.getByRole('button', { name: 'View weekly schedule for group 3, cs whatever', exact: true });
    await view.click();
    const complete = page.getByRole('region', { name: 'Group 3 complete weekly schedule', exact: true });
    assert.equal(await complete.locator('.schedule-slot').count(), schedule.length);
    assert.equal(await complete.getByRole('table').count(), 1);
    const earlySlot = await complete.getByRole('cell', { name: 'Thursday, other times' }).innerText();
    for (const detail of ['CSEN701', 'Lab', '07:00-08:00', 'Early Lab']) assert.ok(earlySlot.includes(detail));
    for (const slot of schedule) assert.ok((await complete.innerText()).includes(slot.location));
    assert.ok((await page.locator('.schedule-destination-table').innerText()).includes('CSEN701, CSEN702'));
    const output = process.env.PROJECT_X_SCREENSHOT_DIR;
    if (output) { fs.mkdirSync(output, { recursive: true }); await page.screenshot({ path: path.join(output, 'swap-destinations-desktop.png'), fullPage: true }); }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    for (const button of await page.locator('.schedule-view-tabs button').all()) {
      const bounds = await button.boundingBox(); assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390);
    }
    await page.getByRole('button', { name: 'Close schedule', exact: true }).click();
    const mobileAction = await view.boundingBox();
    assert.ok(mobileAction.x >= 0 && mobileAction.x + mobileAction.width <= 390);
    await view.click();
    await complete.waitFor();
    if (output) await page.screenshot({ path: path.join(output, 'swap-destinations-mobile.png'), fullPage: true });
    await page.getByLabel('Academic term', { exact: true }).selectOption('other');
    await page.getByRole('status').filter({ hasText: 'No other published group' }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Group 3 complete weekly schedule', exact: true }).count(), 0);
    assert.equal(await view.count(), 0);
    await page.getByLabel('Academic term', { exact: true }).selectOption('term');
    await view.waitFor();
    await page.evaluate(() => { window.destinationMode = 'error'; });
    await page.getByRole('button', { name: 'Refresh schedule', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Could not load destination groups. Retry the request.' }).waitFor();
    await page.evaluate(() => { window.destinationMode = ''; });
    await page.getByRole('alert').filter({ hasText: 'Could not load destination groups.' }).getByRole('button', { name: 'Retry', exact: true }).click();
    await view.waitFor();
    await page.getByRole('button', { name: 'My schedule', exact: true }).click();
    await page.getByRole('heading', { name: 'Registered courses', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Eligible destination groups', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.testRequests.some(r => r.method !== 'GET')), false);

    await page.getByRole('button', { name: 'Swap destination groups', exact: true }).click();
    const history = page.getByRole('region', { name: 'My swap requests' });
    const submit = page.getByRole('button', { name: 'Submit whole-schedule swap request' });
    const current = page.getByRole('region', { name: 'Your saved current schedule' });
    await current.waitFor();
    assert.equal(await current.getByRole('table').count(), 1);
    assert.ok(await submit.isDisabled());
    await page.getByRole('checkbox', { name: /Include Group 3/ }).check();
    await page.getByRole('checkbox', { name: /Include Group 4/ }).check();
    await submit.click();
    await page.getByRole('button', { name: 'My requests', exact: true }).click();
    await history.getByText('Open', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.testRequests.find(r => r.method === 'POST').body), { termId: 'term', desiredTemplateIds: ['group3', 'group4'], circleOptIn: false });
    assert.match(await history.innerText(), /Wants: Group 3 .* or Group 4/);
    await history.getByRole('button', { name: 'View saved schedule' }).click();
    assert.equal(await history.locator('.schedule-slot').count(), schedule.length);
    assert.equal(await history.getByRole('table').count(), 2);
    await history.getByRole('button', { name: 'Withdraw request' }).click();
    await history.getByText('Withdrawn', { exact: true }).waitFor();
    assert.equal(await history.getByRole('button', { name: 'Withdraw request' }).count(), 0);
    await page.evaluate(() => { window.destinationMode = 'error'; });
    await page.getByRole('button', { name: 'Refresh schedule', exact: true }).click();
    await page.getByRole('button', { name: 'Eligible requests', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Could not load eligible requests.' }).waitFor();
    await page.getByRole('button', { name: 'My requests', exact: true }).click();
    await history.getByText('Withdrawn', { exact: true }).waitFor();

    await page.evaluate(() => { window.destinationMode = ''; window.viewer = true; });
    await page.getByRole('button', { name: 'Refresh schedule', exact: true }).click();
    await page.getByRole('button', { name: 'Eligible requests', exact: true }).click();
    const incoming = page.getByRole('region', { name: 'Requests you can complete' });
    await incoming.getByText(/Anonymous student · Group 2/).waitFor();
    await incoming.getByRole('button', { name: 'View complete timetable', exact: true }).click();
    assert.equal(await incoming.locator('.schedule-slot').count(), schedule.length);
    assert.equal(await incoming.getByRole('table').count(), 2);
    await incoming.getByRole('button', { name: 'Complete whole-schedule swap' }).click();
    await page.getByRole('status').filter({ hasText: 'Whole-schedule swap completed.' }).waitFor();
    await page.getByRole('button', { name: 'My requests', exact: true }).click();
    await history.getByText('Completed', { exact: true }).waitFor();
    await history.getByText(/Completed by you/).waitFor();
    await history.getByText(/Swapped into Group 2/).waitFor();
    await page.getByRole('button', { name: 'Destination groups', exact: true }).click();
    await page.getByText(/Current group: Group 2/).waitFor();
    await page.getByRole('button', { name: 'My requests', exact: true }).click();
    assert.equal(await history.getByRole('button', { name: 'Withdraw request' }).count(), 0);
    await page.getByRole('button', { name: 'Eligible requests', exact: true }).click();
    assert.equal(await incoming.getByRole('button', { name: 'Complete whole-schedule swap' }).count(), 0);
    assert.deepEqual(errors, []);
    const advising = await browser.newPage();
    await advising.setContent('<div id="root"></div>');
    await advising.evaluate(() => { window.testRole = 'ADVISING_STUDENT'; });
    await advising.addScriptTag({ content: bundle.outputFiles[0].text });
    await advising.getByLabel('Academic term', { exact: true }).waitFor();
    assert.equal(await advising.getByRole('button', { name: 'Swap destination groups', exact: true }).count(), 0);
  } finally { await browser.close(); }
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('FR34 is discoverable and shows complete destinations, empty terms and recoverable errors', { skip: !chromium }, async () => {
  const courses = ['CSEN701', 'CSEN702'].map(courseCode => ({ courseCode, courseName: courseCode, creditHours: 4 }));
  const schedule = courses.flatMap((course, n) => ['Lecture', 'Tutorial', 'Lab'].map((type, index) => ({ ...course, type,
    slotId: `${course.courseCode}-${type}`, day: ['Sunday', 'Monday', 'Tuesday'][index], period: n + 1,
    startTime: n ? '10:00' : '08:15', endTime: n ? '11:30' : '09:45', location: `${course.courseCode}-${type}-Room` })));
  const own = { student: { studentId: '90-10703', fullName: 'Test Student' }, academicTerm: { termId: 'term', name: 'Test Term' },
    group: { name: '2' }, status: 'Processed', complete: true, registeredCourses: courses, totalCreditHours: 8, schedule, validationIssues: [] };
  const destination = { templateId: 'group3', name: 'cs whatever', groupNumber: '3', sameTimetable: false, registeredCourses: courses, schedule };
  const mockApi = `
    const own = ${JSON.stringify(own)};
    const destination = ${JSON.stringify(destination)};
    window.testRequests = [];
    export const getAcademicTerms = async () => [{ id: 'term', name: 'Test Term' }, { id: 'other', name: 'Other Term' }];
    export async function request(url, options = {}) {
      window.testRequests.push({ url, method: options.method || 'GET' });
      const term = new URLSearchParams(url.split('?')[1]).get('termId');
      if (url.startsWith('/scheduling/my/swap-destinations?')) {
        if (window.destinationMode === 'error') { const e = new Error('Could not load destination groups.'); e.hint = 'Retry the request.'; throw e; }
        return { academicTerm: { name: term === 'term' ? 'Test Term' : 'Other Term' }, currentGroupNumber: '2', registeredCourseCodes: ['CSEN701','CSEN702'],
          eligibleDestinationGroups: term === 'term' ? [destination] : [], count: term === 'term' ? 1 : 0 };
      }
      if (url.startsWith('/scheduling/my/schedule?')) return own;
      throw Error('Unexpected request: ' + url);
    }`;
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import { createRoot } from 'react-dom/client'; import ProcessedSchedule from './src/scheduling/ProcessedSchedule.jsx'; createRoot(document.getElementById('root')).render(<ProcessedSchedule/>);", resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-api-and-user', setup(build) {
      build.onResolve({ filter: /(?:api|useAuth)\.js$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path.includes('useAuth')
        ? "export const useAuth = () => ({ user: { id: 'student', role: window.testRole || 'NORMAL_STUDENT' } });" : mockApi }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const css = ['styles.css', 'scheduling/schedule.css'].map(file => fs.readFileSync(path.resolve(__dirname, '../client/src', file), 'utf8')).join('\n').replace(/@import\s+url\([^)]*\)\s*;/g, '');
    await page.setContent(`<style>${css}</style><div id="root"></div>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'Swap destination groups', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Choose an academic term to view eligible swap' }).waitFor();
    assert.equal(await page.getByLabel('Academic term', { exact: true }).inputValue(), '');
    assert.deepEqual(await page.evaluate(() => window.testRequests), []);
    await page.getByLabel('Academic term', { exact: true }).selectOption('term');
    const view = page.getByRole('button', { name: 'View weekly schedule for group 3, cs whatever', exact: true });
    await view.click();
    const complete = page.getByRole('region', { name: 'Group 3 complete weekly schedule', exact: true });
    assert.equal(await complete.locator('article').count(), 6);
    assert.equal(await complete.locator('.schedule-component-table tbody tr').count(), 6);
    assert.equal(await complete.locator('.schedule-timetable tbody tr').count(), 5);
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
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await view.waitFor();
    await page.getByRole('button', { name: 'My schedule', exact: true }).click();
    await page.getByRole('heading', { name: 'Registered courses', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Eligible destination groups', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.testRequests.some(r => r.method !== 'GET')), false);
    assert.deepEqual(errors, []);
    const advising = await browser.newPage();
    await advising.setContent('<div id="root"></div>');
    await advising.evaluate(() => { window.testRole = 'ADVISING_STUDENT'; });
    await advising.addScriptTag({ content: bundle.outputFiles[0].text });
    await advising.getByLabel('Academic term', { exact: true }).waitFor();
    assert.equal(await advising.getByRole('button', { name: 'Swap destination groups', exact: true }).count(), 0);
  } finally { await browser.close(); }
});

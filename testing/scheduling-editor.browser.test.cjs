const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('schedule controls support existing assignments and creating additional numbered groups', { skip: !chromium }, async () => {
  const periods = [['08:15', '09:45'], ['10:00', '11:30'], ['11:45', '13:15'], ['13:45', '15:15'], ['15:45', '17:15']];
  const slot = (_id, type, group, day, period, location = 'H1') => ({ _id, type, group, day, period, meetingNumber: 1, startTime: periods[period - 1][0], endTime: periods[period - 1][1], location });
  const offering = { _id: 'offering', course: { _id: 'course', code: 'CSEN701', name: 'Embedded System Architecture', creditHours: 4, contactHours: { lecture: 2, tutorial: 2, lab: 2 } },
    instructorNames: ['Example Instructor'],
    scheduleSlots: [slot('l1', 'Lecture', '1', 'Sunday', 1), slot('l4', 'Lecture', '1', 'Tuesday', 2, 'H2'),
      slot('t1', 'Tutorial', '1', 'Monday', 3), slot('b1', 'Lab', '1', 'Thursday', 5),
      slot('l3', 'Lecture', '3', 'Wednesday', 2), slot('t3', 'Tutorial', '3', 'Monday', 2), slot('b3', 'Lab', '3', 'Thursday', 4)] };
  const template = { _id: 'template', name: 'CS semester 7', academicTerm: 'term', major: 'CS', semester: 7, groupNumber: '1', published: true,
    assignable: true, assignedCount: 1, revision: 4, offerings: [{ courseOffering: 'offering', slotIds: ['l1', 't1', 'b1'] }] };
  const mockApi = `
    export const offering = ${JSON.stringify(offering)};
    let template = ${JSON.stringify(template)};
    let newTemplate;
    let assigned = false;
    window.testRequests = [];
    export const updateOfferingSlots = async (id, body) => { window.savedSlots = body.scheduleSlots; return { data: offering }; };
    export async function request(url, options = {}) {
      window.testRequests.push({ url, ...options });
      if (options.method === 'PUT' && url === '/scheduling/templates/template') {
        if (window.rejectSave) throw new Error('Timetable clash. Choose another time and retry.');
        template = { ...template, ...options.body, revision: template.revision + 1 }; return template;
      }
      if (options.method === 'POST' && url === '/scheduling/templates') {
        newTemplate = { ...options.body, _id: 'template3', assignable: true, assignedCount: 0 }; return newTemplate;
      }
      if (url === '/scheduling/assign') { assigned = true; return {}; }
      if (url.startsWith('/scheduling/templates?')) return [template, newTemplate].filter(Boolean);
      if (url === '/scheduling/templates/template') return template;
      if (url.startsWith('/scheduling/options?')) return [offering];
      if (url === '/scheduling/majors') return ['CS'];
      if (url.startsWith('/scheduling/curriculum-courses?')) return [{ ...offering.course, offering: { status: 'Open', scheduleSlots: offering.scheduleSlots } }];
      if (url.startsWith('/scheduling/students?')) return { students: [{ id: 'student', studentId: '90-10703', fullName: 'Test Student', major: 'CS', semester: 7,
        assignment: assigned ? { status: 'Processed', groupNumber: '1' } : null }] };
      throw Error('Unexpected API request: ' + url);
    }`;
  const bundle = await esbuild.build({
    stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import TemplateManager from './src/scheduling/TemplateManager.jsx';
      import SlotManagerModal from './src/offerings/SlotManagerModal.jsx';
      import { offering } from './src/offerings/api.js';
      createRoot(document.getElementById('root')).render(window.testSlotManager
        ? <SlotManagerModal offering={offering} onSaved={() => {}} onClose={() => {}}/>
        : <main className="scheduling-workspace"><TemplateManager termId="term" onAssigned={() => {}}/></main>);
    `, resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-api', setup(build) {
      build.onResolve({ filter: /api\.js$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: mockApi }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    const css = ['styles.css', 'scheduling/schedule.css'].map(file => fs.readFileSync(path.resolve(__dirname, '../client/src', file), 'utf8')).join('\n').replace(/@import\s+url\([^)]*\)\s*;/g, '');
    await page.setContent(`<style>${css}</style><div id="root" style="max-width:1280px;margin:auto;padding:16px"></div>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'Edit schedule', exact: true }).click();
    await page.getByRole('heading', { name: 'Edit schedule', exact: true }).waitFor();
    const meeting = type => page.getByLabel(`CSEN701 ${type} meeting 1 slot and room`, { exact: true });
    assert.equal(await page.getByLabel('Student group', { exact: true }).inputValue(), '1');
    assert.equal(await meeting('Lecture').inputValue(), 'l1');
    assert.deepEqual(await meeting('Lecture').locator('option').evaluateAll(options => options.map(option => option.value)), ['', 'l1', 'l4']);
    await meeting('Lecture').selectOption('');
    assert.equal(await page.getByRole('button', { name: 'Save schedule', exact: true }).isDisabled(), true);
    await meeting('Lecture').selectOption('l4');
    assert.equal(await meeting('Tutorial').inputValue(), 't1');
    assert.equal(await meeting('Lab').inputValue(), 'b1');
    assert.equal(await page.locator('.schedule-timetable tbody tr').count(), 5);
    assert.equal(await page.locator('td[aria-label="Tuesday, Slot 2"] article').count(), 1);
    assert.equal(await page.locator('td[aria-label="Wednesday, Slot 2"] article').count(), 0);
    assert.match(await page.locator('td[aria-label="Tuesday, Slot 2"]').innerText(), /CSEN701\s+10:00-11:30\s+Lecture · meeting 1\s+H2/);
    assert.doesNotMatch(await page.locator('main').innerText(), /Section [12]/);
    const output = process.env.PROJECT_X_SCREENSHOT_DIR;
    if (output) { fs.mkdirSync(output, { recursive: true }); await page.screenshot({ path: path.join(output, 'schedule-editor-desktop.png'), fullPage: true }); }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('.schedule-timetable-wrap').evaluate(element => element.scrollWidth > element.clientWidth), true);
    for (const field of await page.locator('.schedule-time-picker select').all()) {
      const bounds = await field.boundingBox(); assert.ok(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 390);
    }
    if (output) await page.screenshot({ path: path.join(output, 'schedule-editor-mobile.png'), fullPage: true });
    await page.evaluate(() => { window.rejectSave = true; });
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Timetable clash' }).waitFor();
    await page.evaluate(() => { window.rejectSave = false; });
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Schedule saved' }).waitFor();
    const saved = await page.evaluate(() => window.testRequests.filter(r => r.method === 'PUT' && r.url.includes('/templates/')).at(-1));
    assert.deepEqual(saved.body.offerings[0].slotIds, ['t1', 'b1', 'l4']);
    assert.equal(saved.body.groupNumber, '1');
    await page.getByLabel('Published schedule').selectOption('template');
    await page.getByLabel('Find student by ID', { exact: true }).fill('90-10703');
    await page.getByRole('button', { name: 'Assign schedule', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Schedule assigned to the student' }).waitFor();
    await page.getByRole('checkbox', { name: /This student already has a schedule/ }).check();
    await page.getByRole('button', { name: 'Reassign schedule', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Student reassigned' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.testRequests.filter(r => r.url === '/scheduling/assign').map(r => r.method)), ['POST', 'PUT']);

    await page.getByRole('button', { name: 'Create schedule', exact: true }).click();
    await page.getByLabel('Schedule name', { exact: true }).fill('Additional Group 3');
    await page.getByLabel('Student group', { exact: true }).fill('0');
    await page.getByText('Enter a positive whole group number without leading zeros.', { exact: true }).waitFor();
    await page.getByLabel('Student group', { exact: true }).fill('3');
    await page.getByRole('combobox', { name: /^Semester/ }).selectOption('7');
    await page.getByRole('button', { name: 'Add course to schedule' }).click();
    assert.deepEqual(await meeting('Lecture').locator('option').evaluateAll(options => options.map(option => option.value)), ['', 'l3']);
    await meeting('Lecture').selectOption('l3');
    await meeting('Tutorial').selectOption('t3');
    await meeting('Lab').selectOption('b3');
    await page.getByLabel('Publish this schedule so it can be assigned to students').check();
    await page.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await page.getByRole('option', { name: /Group 3 · Additional Group 3/ }).waitFor({ state: 'attached' });
    const created = await page.evaluate(() => window.testRequests.find(r => r.method === 'POST' && r.url === '/scheduling/templates'));
    assert.equal(created.body.groupNumber, '3');
    assert.deepEqual(created.body.offerings[0].slotIds, ['l3', 't3', 'b3']);
    assert.deepEqual(failures, []);

    const slotsPage = await browser.newPage();
    await slotsPage.setContent(`<style>${css}</style><div id="root"></div>`);
    await slotsPage.evaluate(() => { window.testSlotManager = true; });
    await slotsPage.addScriptTag({ content: bundle.outputFiles[0].text });
    await slotsPage.getByRole('button', { name: 'Add Slot', exact: true }).click();
    await slotsPage.getByLabel('Group for slot 8', { exact: true }).fill('12');
    await slotsPage.getByTitle('Select an instructor or TA assigned to this course offering').last().selectOption('Example Instructor');
    await slotsPage.getByRole('button', { name: 'Save Schedule Slots', exact: true }).click();
    await slotsPage.waitForFunction(() => Array.isArray(window.savedSlots));
    assert.equal(await slotsPage.evaluate(() => window.savedSlots.at(-1).group), '12');
    assert.equal(await slotsPage.evaluate(() => window.savedSlots.at(-1).instructor), 'Example Instructor');
  } finally { await browser.close(); }
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('a coordinator can save a complete group without adding an unavailable flexible course', { skip: !chromium, timeout: 60000 }, async () => {
  const offering = { _id: 'offering', course: { _id: 'course', code: 'REQUIRED101', name: 'Required subject', creditHours: 4, contactHours: { lecture: 2 } },
    scheduleSlots: [{ _id: 'slot', group: '1', type: 'Lecture', meetingNumber: 1, day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'H1' }] };
  const template = { _id: 'template', name: 'Complete schedule', academicTerm: 'term', major: 'CS', semester: 1, groupNumber: '1',
    published: true, assignable: true, assignedCount: 0, revision: 0, offerings: [{ courseOffering: 'offering', slotIds: ['slot'] }] };
  const fixture = `
    const offering = ${JSON.stringify(offering)};
    const template = ${JSON.stringify(template)};
    window.saved = null;
    export async function request(url, options = {}) {
      if (url === '/scheduling/majors') return ['CS'];
      if (url.startsWith('/scheduling/templates?')) return [template];
      if (url.startsWith('/scheduling/options?')) return [offering];
      if (url.startsWith('/scheduling/students?')) return {students: []};
      if (url.startsWith('/scheduling/curriculum-courses?')) return [
        {...offering.course, requiredForSemester: true, offering: {...offering, status: 'Open'}},
        {_id: 'flexible', code: 'AVAILABLE901', name: 'Flexible subject', requiredForSemester: false, offering: null}
      ];
      if (url === '/scheduling/templates/template') {
        if (options.method === 'PUT') { window.saved = options.body; return {...template, ...options.body, revision: 1}; }
        return template;
      }
      throw Error('Unexpected fixture request: ' + url);
    }`;
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import {createRoot} from 'react-dom/client'; import Manager from './src/scheduling/TemplateManager.jsx'; createRoot(document.getElementById('root')).render(<Manager termId='term' onAssigned={()=>{}}/>);", resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-api', setup(build) {
      build.onResolve({ filter: /api\.js$/ }, () => ({ path: 'api', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixture }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL });
  try {
    const page = await browser.newPage();
    const failures = []; page.on('pageerror', error => failures.push(error.message));
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'Edit schedule', exact: true }).click();
    await page.getByText('Flexible semester · subject to prerequisites', { exact: true }).waitFor();
    const save = page.getByRole('button', { name: 'Save schedule', exact: true });
    assert.equal(await save.isEnabled(), true, 'An available flexible course must not block saving the required timetable');
    await save.click();
    await page.getByRole('status').filter({ hasText: 'Schedule saved' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.saved.offerings), [{ courseOffering: 'offering', slotIds: ['slot'] }]);
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
});

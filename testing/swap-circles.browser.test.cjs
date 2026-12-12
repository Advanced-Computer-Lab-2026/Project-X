const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('students discover circles, opt in, review anonymous moves, confirm together, decline and retry on mobile and desktop', { skip: !chromium, timeout: 90000 }, async () => {
  const groups = ['12', '24', '36'].map(groupNumber => ({ templateId: `group-${groupNumber}`, groupNumber, name: `CS Group ${groupNumber}` }));
  const courses = [{ courseCode: 'CSEN701', courseName: 'Software Engineering', creditHours: 4 }];
  const schedule = [{ ...courses[0], slotId: 'lecture', type: 'Lecture', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'H12' },
    { ...courses[0], slotId: 'tutorial', type: 'Tutorial', day: 'Monday', period: 2, startTime: '10:00', endTime: '11:30', location: 'C1.220' }];
  const state = { optIn: [false, true, true], matching: false, circle: null, failRead: false };
  const calls = [], errors = [];
  function circleFor(viewer) {
    if (!state.circle) return null;
    return { circleId: 'browser-circle', status: state.circle.status, sourceGroup: groups[viewer], destinationGroup: groups[(viewer + 1) % 3],
      expiresAt: new Date(Date.now() + 600000).toISOString(), acceptedCount: state.circle.accepted.filter(Boolean).length,
      acceptedByYou: state.circle.accepted[viewer], closedReason: state.circle.status === 'Declined' ? 'A participant declined. Your original request is available again.' : '',
      destinationSchedule: { schedule, registeredCourses: courses },
      movements: groups.map((group, index) => ({ isYou: index === viewer, fromGroup: group.groupNumber,
        toGroup: groups[(index + 1) % 3].groupNumber, accepted: state.circle.accepted[index] })) };
  }
  async function api(viewer, url, options = {}) {
    calls.push({ viewer, url, options });
    if (url.startsWith('/scheduling/my/swap-destinations?')) return { academicTerm: { name: 'Winter fixture' }, currentGroup: groups[viewer],
      currentSchedule: { schedule }, registeredCourseCodes: ['CSEN701'], eligibleDestinationGroups: groups.filter((_, index) => index !== viewer).map(group => ({ ...group, registeredCourses: courses, schedule })) };
    if (url.startsWith('/scheduling/my/open-swap-requests?')) return { requests: [] };
    if (url.startsWith('/scheduling/my/swap-requests?')) return [];
    if (url.startsWith('/scheduling/my/swap-circles?')) {
      if (state.failRead) return { failure: 'Could not load circles. Try again.' };
      return { circles: state.circle ? [circleFor(viewer)] : [], openRequest: state.circle?.status === 'Completed' ? null
        : { requestId: `request-${viewer}`, circleOptIn: state.optIn[viewer] } };
    }
    if (url.endsWith('/circles') && options.method === 'PATCH') { state.optIn[viewer] = options.body.circleOptIn; return {}; }
    if (url.endsWith('/find')) {
      if (state.matching) state.circle = { status: 'Awaiting confirmations', accepted: [false, false, false] };
      return { circle: circleFor(viewer) };
    }
    if (url.endsWith('/respond')) {
      if (options.body.decision === 'decline') state.circle.status = 'Declined';
      else { state.circle.accepted[viewer] = true; if (state.circle.accepted.every(Boolean)) state.circle.status = 'Completed'; }
      return { circle: circleFor(viewer) };
    }
    throw Error('Unexpected fixture API: ' + url);
  }
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import {createRoot} from 'react-dom/client'; import Swaps from './src/scheduling/SwapDestinationGroups.jsx'; createRoot(document.getElementById('root')).render(<Swaps termId='term'/>);", resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-api', setup(build) {
      build.onResolve({ filter: /\/api\.js$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: "export async function request(url, options = {}) { const result = await window.circleRequest(url, {method: options.method, body: options.body}); if (result.failure) throw Error(result.failure); return result; }" }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL });
  try {
    const pages = [];
    const css = ['styles.css', 'ui-system.css', 'table-fit.css', 'scheduling/schedule.css'].map(file => fs.readFileSync(path.resolve(__dirname, '../client/src', file), 'utf8')).join('\n').replace(/@import\s+url\([^)]*\)\s*;/g, '');
    for (let viewer = 0; viewer < 3; viewer++) {
      const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
      page.on('pageerror', error => errors.push(error.message));
      await page.exposeFunction('circleRequest', (url, options) => api(viewer, url, options));
      await page.setContent(`<style>${css}</style><div class="app"><main class="portal-content scheduling-workspace"><div id="root"></div></main></div>`);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.getByRole('button', { name: 'Explore swap circles' }).click();
      pages.push(page);
    }
    const [first, second, third] = pages;
    await first.getByRole('button', { name: 'Enable swap circles' }).click();
    await first.getByRole('button', { name: 'Find a swap circle', exact: true }).click();
    await first.getByRole('status').filter({ hasText: 'No complete circle yet' }).waitFor();
    state.matching = true;
    await first.getByRole('button', { name: 'Find a swap circle', exact: true }).click();
    const proposal = first.getByRole('article', { name: 'Awaiting confirmations swap circle', exact: true });
    await proposal.waitFor();
    assert.equal(await proposal.getByRole('listitem').count(), 3);
    assert.match(await proposal.innerText(), /Group 12.*Group 24/s);
    assert.equal(await proposal.getByText('Another student', { exact: true }).count(), 2);
    await proposal.getByRole('button', { name: 'Review destination timetable' }).click();
    const preview = first.getByRole('region', { name: 'Your destination timetable' });
    assert.equal(await preview.locator('.schedule-slot').count(), schedule.length);
    assert.match(await preview.innerText(), /C1.220/);
    const output = process.env.PROJECT_X_SCREENSHOT_DIR;
    if (output) { fs.mkdirSync(output, { recursive: true }); await first.screenshot({ path: path.join(output, 'swap-circle-desktop.png'), fullPage: true }); }
    await first.setViewportSize({ width: 390, height: 844 });
    assert.equal(await first.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const timetable = preview.getByRole('table');
    assert.ok((await timetable.boundingBox()).width >= 940, 'The calendar should scroll with readable columns instead of crushing its text');
    assert.equal(await preview.locator('.schedule-timetable-wrap').evaluate(element => getComputedStyle(element).overflowX), 'auto');
    if (output) await first.screenshot({ path: path.join(output, 'swap-circle-mobile.png'), fullPage: true });
    await proposal.getByRole('button', { name: 'Accept this circle', exact: true }).click();
    await proposal.getByRole('button', { name: 'Accepted by you', exact: true }).waitFor();
    assert.ok(await proposal.getByRole('button', { name: 'Accepted by you', exact: true }).isDisabled());
    for (const page of [second, third]) {
      await page.getByRole('button', { name: 'Refresh circles', exact: true }).click();
      await page.getByRole('button', { name: 'Accept this circle', exact: true }).waitFor();
    }
    await second.getByRole('button', { name: 'Accept this circle', exact: true }).click();
    await second.getByText('2 of 3 accepted', { exact: false }).waitFor();
    await third.getByRole('button', { name: 'Accept this circle', exact: true }).click();
    await third.getByRole('article', { name: 'Completed swap circle', exact: true }).waitFor();
    assert.match(await third.getByRole('status').innerText(), /All three students accepted/);
    await first.getByRole('button', { name: 'Refresh circles', exact: true }).click();
    await first.getByRole('article', { name: 'Completed swap circle', exact: true }).waitFor();
    assert.equal(await first.getByRole('button', { name: 'Accept this circle', exact: true }).count(), 0);
    state.circle = { status: 'Awaiting confirmations', accepted: [false, false, false] };
    await first.getByRole('button', { name: 'Refresh circles', exact: true }).click();
    await first.getByRole('button', { name: 'Decline circle', exact: true }).click();
    await first.getByRole('article', { name: 'Declined swap circle', exact: true }).waitFor();
    await first.getByRole('button', { name: 'Find a swap circle', exact: true }).waitFor();
    state.failRead = true;
    await first.getByRole('button', { name: 'Refresh circles', exact: true }).click();
    const alert = first.getByRole('alert').filter({ hasText: 'Could not load circles' });
    await alert.waitFor();
    state.failRead = false;
    await alert.getByRole('button', { name: 'Retry', exact: true }).click();
    await alert.waitFor({ state: 'hidden' });
    assert.ok(calls.some(call => call.options.method === 'PATCH' && call.options.body.circleOptIn === true));
    assert.equal(calls.filter(call => call.url.endsWith('/respond') && call.options.body.decision === 'accept').length, 3);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

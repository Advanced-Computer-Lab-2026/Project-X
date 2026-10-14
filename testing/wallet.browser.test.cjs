const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const clientRequire = createRequire(path.resolve(__dirname, '../client/package.json'));
const esbuild = clientRequire('esbuild');
let chromium;
try { ({ chromium } = require(process.env.PROJECT_X_PLAYWRIGHT_PATH || 'playwright')); } catch {}

test('wallet-only integration preserves academic views and displays balances, history and retry states', { skip: !chromium }, async () => {
  const fixtureApi = `
    window.testRequests = [];
    export const getAcademicTerms = async () => [];
    export const api = {};
    export const onSessionInvalid = () => () => {};
    const student = { _id: 'student', fullName: 'Wallet Student', studentId: '64-06741', email: 'wallet@student.guc.edu.eg',
      active: true, major: 'CS', semester: 6, preferences: [], updatedAt: '2026-10-11T09:30:00Z', courseRecord: { completed: [], remaining: [],
      current: [{ courseCode: 'CSEN701', courseName: 'Embedded System Architecture', creditHours: 4,
        slots: [{ type: 'Lecture', day: 'Sunday', startTime: '08:15', endTime: '09:45', location: 'C7.218' }] }] } };
    export async function request(url, options = {}) {
      window.testRequests.push({ url, method: options.method || 'GET' });
      if (url === '/advising-students/me/wallet') {
        if (window.walletMode === 'error') { const error = new Error('Could not load your wallet.'); error.hint = 'Retry the request.'; throw error; }
        if (window.walletMode === 'pending') return new Promise(() => {});
        if (window.walletMode === 'empty') return { balance: 0, transactions: [] };
        return { balance: 150, transactions: [
          { id: 'credit', direction: 'CREDIT', amount: 200, date: '2026-10-11T09:30:00Z', related: { type: 'Refund', reference: 'Request 101' }, balanceAfter: 200 },
          { id: 'debit', direction: 'DEBIT', amount: 50, date: '2026-10-11T10:30:00Z', related: { type: 'Payment', reference: 'Payment 102' }, balanceAfter: 150 }
        ] };
      }
      if (url === '/advising-students/me' || url === '/advising-students/student') return { student };
      if (url === '/advising-students/student/mandatory-candidates') return { count: 0, totalCreditHours: 0, candidates: [] };
      if (url === '/advising-students/me/transcript') return { years: [], entries: [] };
      throw Error('Unexpected request: ' + url);
    }`;
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import { createRoot } from 'react-dom/client'; import AdvisingDetails from './src/advising/AdvisingDetails.jsx'; createRoot(document.getElementById('root')).render(<AdvisingDetails self={!window.staffView} studentId='student'/>);", resolveDir: path.resolve(__dirname, '../client'), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'fixture-shared-api', setup(build) {
      build.onResolve({ filter: /^\.\.\/api\.js$/ }, () => ({ path: 'shared-api', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: fixtureApi }));
    } }],
  });
  const browser = await chromium.launch({ headless: true, channel: process.env.PROJECT_X_BROWSER_CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const css = ['styles.css', 'workspace.css', 'scheduling/schedule.css'].map(file => fs.readFileSync(path.resolve(__dirname, '../client/src', file), 'utf8')).join('\n').replace(/@import\s+url\([^)]*\)\s*;/g, '');
    await page.setContent(`<style>${css}</style><main class="portal-content"><div id="root"></div></main>`);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.getByRole('button', { name: 'CSEN701', exact: true }).click();
    await page.getByRole('region', { name: 'Assigned course details' }).waitFor();
    const wallet = page.getByRole('tab', { name: 'Wallet', exact: true });
    await wallet.click();
    await page.getByRole('heading', { name: 'Transaction history', exact: true }).waitFor();
    const balance = page.locator('.detail-grid div').filter({ hasText: 'CURRENT BALANCE' });
    assert.equal(await balance.locator('b').innerText(), '150');
    assert.equal(await page.locator('tbody tr').count(), 2);
    assert.ok((await page.locator('tbody').innerText()).includes('+200'));
    assert.ok((await page.locator('tbody').innerText()).includes('50'));
    assert.ok((await page.locator('tbody').innerText()).includes('Request 101'));
    assert.ok((await page.locator('tbody').innerText()).includes('Payment 102'));
    const output = process.env.PROJECT_X_SCREENSHOT_DIR;
    if (output) { fs.mkdirSync(output, { recursive: true }); await page.screenshot({ path: path.join(output, 'wallet-desktop.png'), fullPage: true }); }
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (output) await page.screenshot({ path: path.join(output, 'wallet-mobile.png'), fullPage: true });

    const history = page.getByRole('tab', { name: 'Academic history', exact: true });
    await history.click();
    await page.evaluate(() => { window.walletMode = 'empty'; });
    await wallet.click();
    await page.getByRole('status').filter({ hasText: 'No wallet transactions' }).waitFor();
    assert.equal(await balance.locator('b').innerText(), '0');
    await history.click();
    await page.evaluate(() => { window.walletMode = 'error'; });
    await wallet.click();
    await page.getByRole('alert').filter({ hasText: 'Could not load your wallet.' }).waitFor();
    await page.evaluate(() => { window.walletMode = ''; });
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByRole('heading', { name: 'Transaction history', exact: true }).waitFor();
    await history.click();
    await page.evaluate(() => { window.walletMode = 'pending'; });
    await wallet.click();
    await page.getByRole('status').filter({ hasText: 'Loading wallet' }).waitFor();
    await page.getByRole('tab', { name: 'Scheduling preferences', exact: true }).click();
    await page.getByRole('button', { name: 'Add Preference', exact: true }).click();
    assert.equal(await page.locator('select').first().inputValue(), 'Preferred Day');
    assert.equal(await page.locator('select').nth(1).inputValue(), 'Saturday');
    assert.equal(await page.evaluate(() => window.testRequests.some(r => r.method !== 'GET')), false);
    assert.deepEqual(errors, []);

    const staff = await browser.newPage();
    staff.setDefaultTimeout(10000);
    staff.on('pageerror', error => errors.push(error.message));
    await staff.setContent('<div id="root"></div>');
    await staff.evaluate(() => { window.staffView = true; });
    await staff.addScriptTag({ content: bundle.outputFiles[0].text });
    await staff.getByRole('tab', { name: 'Advising overview', exact: true }).waitFor();
    assert.equal(await staff.getByRole('tab', { name: 'Wallet', exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

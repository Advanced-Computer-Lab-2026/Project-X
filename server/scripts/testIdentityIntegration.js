import 'dotenv/config';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { User } from '../src/models/User.js';
import { Student } from '../src/models/Student.js';

// Read-only integration check: uses existing evaluation credentials and changes no Atlas records.
// Run from server with PLAYWRIGHT_MODULE_PATH pointing to the bundled Playwright index.js.
const processes = [];
let browser;
let phase = 'startup';
async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function waitFor(url, child) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error('A test server stopped before becoming ready.');
    try { if ((await fetch(url)).ok) return; } catch { /* Startup still pending. */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Test server startup timed out. Check database and local server access.');
}
function launch(file, args, cwd, env) {
  const child = spawn(process.execPath, [file, ...args], { cwd, env, windowsHide: true, stdio: 'ignore' });
  processes.push(child);
  return child;
}
async function request(base, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET', headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}
async function snapshot() {
  return JSON.stringify({
    users: await mongoose.connection.db.collection('users').find({}).sort({ _id: 1 }).toArray(),
    students: await mongoose.connection.db.collection('students').find({}).sort({ _id: 1 }).toArray(),
  });
}

async function run() {
  if (!process.env.MONGO_URI || !process.env.SEED_INITIAL_PASSWORD || !process.env.PLAYWRIGHT_MODULE_PATH) {
    throw new Error('Configure MONGO_URI, SEED_INITIAL_PASSWORD and PLAYWRIGHT_MODULE_PATH before this check.');
  }
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const serverDir = resolve(root, 'server');
  const clientDir = resolve(root, 'client');
  const apiPort = await freePort();
  const clientPort = await freePort();
  const origin = `http://127.0.0.1:${clientPort}`;
  const base = `http://127.0.0.1:${apiPort}/api`;
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const before = await snapshot();
  const accounts = [...await User.find({}).lean(), ...await Student.find({}).lean()];
  const backend = launch(resolve(serverDir, 'server.js'), [], serverDir, {
    ...process.env, PORT: String(apiPort), ALLOWED_ORIGINS: origin,
  });
  const frontend = launch(resolve(clientDir, 'node_modules/vite/bin/vite.js'),
    ['--host', '127.0.0.1', '--port', String(clientPort), '--strictPort'], clientDir,
    { ...process.env, VITE_API_URL: base });
  await Promise.all([waitFor(`${base}/health`, backend), waitFor(origin, frontend)]);
  const representatives = new Map();
  let active = 0;
  let inactive = 0;
  for (const account of accounts) {
    const login = await request(base, '/auth/login', { body: { email: account.email, password: process.env.SEED_INITIAL_PASSWORD } });
    if (account.accountStatus !== 'ACTIVE') {
      assert.equal(login.status, 403); assert.equal(login.body.token, undefined); inactive++; continue;
    }
    assert.equal(login.status, 200);
    assert.deepEqual(Object.keys(login.body.user).sort(), ['email', 'fullName', 'id', 'role']);
    assert.equal(login.body.user.id, String(account._id));
    const claims = jwt.verify(login.body.token, process.env.JWT_SECRET.trim(), { algorithms: ['HS256'] });
    assert.equal(claims.role, account.role);
    const me = await request(base, '/auth/me', { token: login.body.token });
    assert.equal(me.status, 200); assert.deepEqual(me.body.user, login.body.user);
    if (!representatives.has(account.role)) representatives.set(account.role, { ...account, token: login.body.token });
    active++;
  }
  assert.equal(representatives.size, 5);
  const staff = representatives.get('COORDINATOR');
  assert.equal((await request(base, '/auth/login', { body: { email: staff.email, password: 'wrong-password' } })).status, 401);
  assert.equal((await request(base, '/auth/login', { body: { email: 'missing-user@guc.edu.eg', password: 'wrong-password' } })).status, 401);
  assert.equal((await request(base, '/auth/login', { body: { email: 'x@example.com', password: 'x' } })).status, 400);
  assert.equal((await request(base, '/auth/me')).status, 401);
  assert.equal((await request(base, '/auth/me', { token: 'invalid' })).status, 401);
  const expired = jwt.sign({ id: String(staff._id), role: staff.role }, process.env.JWT_SECRET.trim(), { expiresIn: '-1h' });
  assert.equal((await request(base, '/auth/me', { token: expired })).status, 401);
  console.log(JSON.stringify({ apiChecks: 'passed', activeAccounts: active, inactiveAccounts: inactive, roles: representatives.size }));

  phase = 'browser startup';
  const playwrightModule = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
  const { chromium } = playwrightModule.default || playwrightModule;
  browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE_PATH || undefined });
  for (const account of representatives.values()) {
    phase = `browser login/reload for ${account.role}`;
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('#login-email').waitFor();
    assert.equal(await page.locator('.student-table').count(), 0);
    await page.getByLabel('GUC email', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(process.env.SEED_INITIAL_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const selector = ['ADMINISTRATOR', 'COORDINATOR'].includes(account.role) ? '.user-name' : '#welcome-title';
    await page.locator(selector).waitFor();
    assert.ok((await page.locator(selector).textContent()).includes(account.fullName));
    assert.equal(await page.locator('[aria-label="Preview permissions as role"]').count(), 0);
    assert.equal(await page.evaluate(() => Boolean(localStorage.getItem('token'))), true);
    if (!['ADMINISTRATOR', 'COORDINATOR'].includes(account.role)) assert.equal(await page.locator('.student-table').count(), 0);
    await page.reload();
    await page.locator(selector).waitFor();
    assert.ok((await page.locator(selector).textContent()).includes(account.fullName));
    await context.close();
  }
  for (const account of [staff, accounts.find((item) => item.accountStatus !== 'ACTIVE')].filter(Boolean)) {
    phase = 'browser rejected login';
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(origin);
    await page.getByLabel('GUC email', { exact: true }).fill(account.email);
    await page.getByLabel('Password', { exact: true }).fill(account === staff ? 'wrong-password' : process.env.SEED_INITIAL_PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
    await context.close();
  }
  const invalidContext = await browser.newContext();
  phase = 'invalid-token restoration';
  await invalidContext.addInitScript(() => localStorage.setItem('token', 'invalid'));
  const invalidPage = await invalidContext.newPage();
  await invalidPage.goto(origin);
  await invalidPage.locator('#login-email').waitFor();
  assert.equal(await invalidPage.evaluate(() => localStorage.getItem('token')), null);
  await invalidContext.close();
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  phase = 'mobile layout';
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(origin); await mobilePage.locator('#login-email').waitFor();
  assert.equal(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.IDENTITY_SCREENSHOT_PATH) await mobilePage.screenshot({ path: process.env.IDENTITY_SCREENSHOT_PATH, fullPage: true });
  await mobileContext.close();
  assert.equal(await snapshot(), before);
  console.log('Browser login and reload passed for all five roles; invalid credentials, inactive accounts, invalid-token restoration and mobile layout passed. Atlas records unchanged.');
}

run().catch((error) => {
  // Assertion output may contain tokens or credentials, so print only the failure type.
  console.error('Identity integration check failed:', error.name, 'during', phase);
  process.exitCode = 1;
}).finally(async () => {
  if (browser) await browser.close();
  for (const child of processes) child.kill();
  await mongoose.disconnect();
});

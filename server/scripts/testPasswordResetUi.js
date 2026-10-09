import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

// Build the client first. This checks the UI using mocked HTTP responses only;
// it never sends external email or connects to MongoDB.
const root = fileURLToPath(new URL('../../', import.meta.url));
if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH to an available Playwright module.');
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
const { preview } = await import(pathToFileURL(resolve(root, 'client/node_modules/vite/dist/node/index.js')).href);
const app = await preview({ root: resolve(root, 'client'), configFile: false,
  preview: { host: '127.0.0.1', port: 0, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ headless: true,
    ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}) });
  const base = `http://127.0.0.1:${app.httpServer.address().port}`;
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (error) => errors.push(error));
    let requests = 0; let confirmations = 0;
    await page.route('**/api/auth/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON();
      if (path.endsWith('/password-reset/request')) {
        requests++;
        assert.equal(body.email.trim().toLowerCase(), 'owner@student.guc.edu.eg');
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: 'If this account is eligible, check your inbox and spam folder.' }) });
      }
      if (path.endsWith('/password-reset/confirm')) {
        confirmations++;
        assert.equal(body.email, 'owner@student.guc.edu.eg');
        assert.equal(body.newPassword, ' New Password 123 ');
        return route.fulfill({ status: confirmations === 1 ? 400 : 200, contentType: 'application/json',
          body: JSON.stringify({ message: confirmations === 1 ? 'The reset code is invalid. Request a new one.' : 'Password reset complete. Log in with your new password.' }) });
      }
      throw new Error('Unexpected authentication request during password-reset UI check');
    });
    await page.goto(base);
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    await page.getByLabel('GUC email', { exact: true }).fill('OWNER@student.guc.edu.eg');
    await page.getByRole('button', { name: 'Send reset code' }).click();
    await page.getByLabel('Six-digit code').waitFor();
    await page.getByRole('button', { name: 'Resend code' }).click();
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /Wait \d+ seconds/);
    assert.equal(requests, 1);
    await page.getByLabel('Six-digit code').fill('000000');
    await page.getByLabel('New password', { exact: true }).fill(' New Password 123 ');
    await page.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.getByText('The reset code is invalid. Request a new one.', { exact: true }).waitFor();
    await page.getByLabel('Six-digit code').fill('123456');
    await page.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.getByRole('heading', { name: 'Password reset.', exact: true }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('token')), null);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await page.getByRole('button', { name: 'Back to login' }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), '');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`Password-reset UI passed at ${width}px: request, resend cooldown, invalid-code retry, success, and return to login.`);
  }
} finally {
  await browser?.close();
  app.httpServer.closeAllConnections();
  await new Promise((resolve) => app.httpServer.close(resolve));
}

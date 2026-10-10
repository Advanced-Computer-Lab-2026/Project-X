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
  for (const width of [1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (error) => errors.push(error));
    let requests = 0; let confirmations = 0;
    let expectedPassword = ' New Password 123 ';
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
        assert.equal(body.newPassword, expectedPassword);
        assert.equal(body.verificationToken, 'verified-test-proof');
        return route.fulfill({ status: 200, json: { message: 'Password reset complete. Log in with your new password.' } });
      }
      if (path.endsWith('/password-reset/verify')) {
        return route.fulfill({ status: body.otp === '123456' ? 200 : 400,
          json: body.otp === '123456' ? { verificationToken: 'verified-test-proof' }
            : { message: 'The reset code is invalid. Request a new one.' } });
      }
      throw new Error('Unexpected authentication request during password-reset UI check');
    });
    await page.goto(base);
    await page.getByRole('button', { name: 'Forgot password?' }).click();
    if (process.env.RESET_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.RESET_SCREENSHOT_DIR, 'reset-email.png'), fullPage: true });
    await page.getByLabel('GUC email', { exact: true }).fill('OWNER@student.guc.edu.eg');
    await page.getByRole('button', { name: 'Send reset code' }).click();
    await page.getByLabel('Six-digit code').waitFor();
    assert.equal(await page.getByRole('button', { name: /Resend in/ }).isDisabled(), true);
    assert.equal(requests, 1);
    await page.getByLabel('Six-digit code').fill('000000');
    if (process.env.RESET_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.RESET_SCREENSHOT_DIR, 'reset-code.png'), fullPage: true });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByLabel('New password', { exact: true }).count(), 0);
    assert.equal(confirmations, 0);
    await page.getByLabel('Six-digit code').fill('123456');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByLabel('New password', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('New password', { exact: true }).inputValue(), '');
    assert.equal(await page.getByLabel('Confirm password', { exact: true }).inputValue(), '');
    assert.equal(await page.locator('#reset-password-help').evaluate((element) => element.classList.contains('met')), false);
    await page.getByLabel('New password', { exact: true }).fill('short');
    assert.equal(await page.locator('#reset-password-help').evaluate((element) => element.classList.contains('met')), false);
    await page.getByLabel('New password', { exact: true }).fill(' New Password 123 ');
    assert.equal(await page.locator('#reset-password-help').evaluate((element) => element.classList.contains('met')), true);
    assert.equal(await page.getByText(/Didn’t receive a code/).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Edit reset code' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: /Resend/ }).count(), 0);
    await page.getByLabel('Confirm password', { exact: true }).fill('Different password');
    await page.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.getByText('Your passwords don’t match. Enter the same password in both fields.').waitFor();
    assert.equal(confirmations, 0);
    await page.getByLabel('Confirm password', { exact: true }).fill(' New Password 123 ');
    await page.getByRole('button', { name: 'Show passwords' }).click();
    assert.equal(await page.getByLabel('New password', { exact: true }).getAttribute('type'), 'text');
    assert.equal(await page.getByLabel('Confirm password', { exact: true }).getAttribute('type'), 'text');
    await page.getByRole('button', { name: 'Hide passwords' }).click();
    assert.equal(await page.getByLabel('New password', { exact: true }).getAttribute('type'), 'password');
    assert.equal(await page.getByLabel('Confirm password', { exact: true }).getAttribute('type'), 'password');
    // Simulate a password manager updating fields without firing input/change.
    await page.evaluate(() => {
      document.querySelector('#reset-password').value = ' Browser Autofill 123 ';
      document.querySelector('#reset-confirm-password').value = ' Browser Autofill 123 ';
    });
    expectedPassword = ' Browser Autofill 123 ';
    await page.getByRole('button', { name: 'Show passwords' }).click();
    assert.equal(await page.getByLabel('New password', { exact: true }).inputValue(), expectedPassword);
    assert.equal(await page.getByLabel('Confirm password', { exact: true }).inputValue(), expectedPassword);
    await page.getByRole('button', { name: 'Hide passwords' }).click();
    if (process.env.RESET_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.RESET_SCREENSHOT_DIR, 'reset-password.png'), fullPage: true });
    await page.getByRole('button', { name: 'Reset password', exact: true }).click();
    await page.getByRole('heading', { name: 'You’re all set.', exact: true }).waitFor();
    if (process.env.RESET_SCREENSHOT_DIR) await page.screenshot({ path: resolve(process.env.RESET_SCREENSHOT_DIR, 'reset-success.png'), fullPage: true });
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

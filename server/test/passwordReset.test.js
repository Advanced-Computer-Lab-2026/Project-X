import assert from 'node:assert/strict';
import { beforeEach, afterEach, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { RevokedToken } from '../models/RevokedToken.js';
import { ResetRateLimit } from '../models/ResetRateLimit.js';
import { resetMailer } from '../services/resetMailer.js';
import { createPasswordResetHandlers } from '../controllers/passwordResetController.js';
import { getPasswordResetConfig } from '../config/passwordReset.js';
import { hashPassword, comparePassword } from '../utils/password.js';
import { requireAuth } from '../middleware/auth.js';
import { login } from '../controllers/authController.js';
import authRoutes from '../routes/auth.js';
import { errorHandler } from '../middleware/errorHandler.js';

const id = '64b000000000000000000001';
let records, counters, sent, time, handlers, failMail, failWrite;
const restorations = [];
function replace(object, key, value) { const original = object[key]; object[key] = value; restorations.push(() => { object[key] = original; }); }
function get(record, key) { return key.split('.').reduce((value, part) => value?.[part], record); }
function put(record, key, value) {
  const parts = key.split('.');
  const leaf = parts.pop();
  let target = record;
  for (const part of parts) target = target[part] ||= {};
  target[leaf] = value;
}
function matches(record, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') return expected.some((part) => matches(record, part));
    const actual = get(record, key);
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      return Object.entries(expected).every(([op, value]) => {
        if (op === '$exists') return (actual !== undefined) === value;
        if (op === '$in') return value.includes(actual);
        if (op === '$gt') return actual > value;
        if (op === '$lt') return actual < value;
        if (op === '$lte') return actual <= value;
        assert.fail(`Unsupported operator ${op}`);
      });
    }
    return expected === null ? actual == null : actual === expected;
  });
}
function apply(record, update) {
  for (const [key, value] of Object.entries(update.$set || {})) put(record, key, structuredClone(value));
  for (const [key, value] of Object.entries(update.$inc || {})) put(record, key, (get(record, key) ?? 0) + value);
}
function query(value) {
  return { select: () => {
    const result = Promise.resolve(structuredClone(value));
    result.lean = async () => structuredClone(value);
    return result;
  } };
}
function response() {
  return { statusCode: 200, headers: {}, set(key, value) { this.headers[key] = value; return this; },
    status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function invoke(handler, body, ip = '127.0.0.1') {
  const res = response();
  await handler({ body, ip }, res, (error) => { res.error = error; });
  return res;
}
async function addAccount(role = 'ADVISOR', extra = {}) {
  const student = role.endsWith('_STUDENT');
  const record = { _id: id, role, fullName: 'Account Owner',
    email: student ? 'owner@student.guc.edu.eg' : 'owner@guc.edu.eg', accountStatus: 'ACTIVE',
    passwordHash: await hashPassword('Old Password 123'), ...extra };
  records[student ? 'Student' : 'User'].push(record);
  return record;
}
const newPassword = ' New Password 123 ';

test('verify rejects wrong codes and a correct fifth check can reset once with its proof', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const otp = sent[0].otp;
  const wrong = otp === '000000' ? '111111' : '000000';
  for (let index = 0; index < 4; index++) {
    const res = await invoke(handlers.verify, { email: account.email, otp: wrong });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.verificationToken, undefined);
  }
  const verified = await invoke(handlers.verify, { email: account.email, otp });
  assert.equal(verified.statusCode, 200);
  assert.equal(account.passwordReset.attempts, 5);
  assert.equal(await comparePassword('Old Password 123', account.passwordHash), true);
  const body = { email: account.email, otp, verificationToken: verified.body.verificationToken, newPassword };
  assert.equal((await invoke(handlers.confirm, body)).statusCode, 200);
  assert.equal((await invoke(handlers.confirm, body)).statusCode, 400);
});

test('verification proof cannot survive resend, expiry, tampering or an email change', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const otp = sent[0].otp;
  const verified = await invoke(handlers.verify, { email: account.email, otp });
  const body = { email: account.email, otp, verificationToken: verified.body.verificationToken, newPassword };
  assert.equal((await invoke(handlers.confirm, { ...body, verificationToken: body.verificationToken + 'x' })).statusCode, 400);
  assert.equal((await invoke(handlers.confirm, { ...body, email: 'other@guc.edu.eg' })).statusCode, 400);
  time = new Date(time.getTime() + 600000);
  assert.equal((await invoke(handlers.confirm, body)).statusCode, 400);
  await invoke(handlers.request, { email: account.email });
  assert.equal((await invoke(handlers.confirm, body)).statusCode, 400);
  assert.equal(await comparePassword('Old Password 123', account.passwordHash), true);
});

beforeEach(() => {
  records = { User: [], Student: [] }; counters = new Map(); sent = []; time = new Date('2026-10-09T12:00:00Z'); failMail = false; failWrite = false;
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  process.env.OTP_SECRET = randomBytes(32).toString('hex');
  Object.assign(process.env, { SMTP_HOST: 'smtp.test.invalid', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_REQUIRE_TLS: 'true', SMTP_FROM: 'no-reply@test.invalid' });
  replace(resetMailer, 'send', async (data) => { if (failMail) throw new Error('private SMTP credentials'); sent.push(data); });
  replace(RevokedToken, 'exists', async () => null);
  for (const Model of [User, Student]) {
    const rows = records[Model.modelName];
    replace(Model, 'findOneAndUpdate', (filter, update) => {
      const record = rows.find((item) => matches(item, filter));
      if (record) apply(record, update);
      return query(record || null);
    });
    replace(Model, 'updateOne', async (filter, update) => {
      if (failWrite) throw new Error('private database failure');
      const record = rows.find((item) => matches(item, filter));
      if (!record) return { modifiedCount: 0 };
      apply(record, update);
      return { modifiedCount: 1 };
    });
    replace(Model, 'findById', (target) => query(rows.find((item) => item._id === target) || null));
    replace(Model, 'findOne', (filter) => query(rows.find((item) => matches(item, filter)) || null));
  }
  replace(ResetRateLimit, 'findOneAndUpdate', async (filter, update) => {
    const record = counters.get(filter._id) || { _id: filter._id, count: 0, ...update.$setOnInsert };
    apply(record, update); counters.set(filter._id, record); return structuredClone(record);
  });
  handlers = createPasswordResetHandlers({ now: () => new Date(time) });
});
afterEach(() => { while (restorations.length) restorations.pop()(); });

test('personal Gmail identities cannot login, authenticate or request and confirm resets', async () => {
  for (const email of ['alyallam708@gmail.com', 'rasha33abbas@gmail.com']) {
    await addAccount('NORMAL_STUDENT', { email });
    assert.equal((await invoke(login, { email, password: 'Old Password 123' })).statusCode, 400);
    assert.equal((await invoke(handlers.request, { email })).statusCode, 400);
    assert.equal((await invoke(handlers.confirm, { email, otp: '123456', newPassword })).statusCode, 400);
    const token = jwt.sign({ id, role: 'NORMAL_STUDENT' }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const blocked = response();
    await requireAuth({ headers: { authorization: `Bearer ${token}` } }, blocked, () => assert.fail('Personal email token accepted'));
    assert.equal(blocked.statusCode, 403);
    records.Student.length = 0;
  }
  assert.equal(sent.length, 0);
});

test('request normalizes emails, rejects unknown addresses and stores only a keyed challenge', async () => {
  const account = await addAccount();
  const eligible = await invoke(handlers.request, { email: ' OWNER@GUC.EDU.EG ' });
  const unknown = await invoke(handlers.request, { email: 'unknown@guc.edu.eg' });
  await addAccount('COORDINATOR', { email: 'inactive@guc.edu.eg', accountStatus: 'INACTIVE' });
  const inactive = await invoke(handlers.request, { email: 'inactive@guc.edu.eg' });
  assert.equal(unknown.statusCode, 400);
  assert.match(unknown.body.message, /^Invalid email\./);
  assert.deepEqual(eligible.body, inactive.body);
  assert.equal(sent.length, 1); assert.match(sent[0].otp, /^\d{6}$/);
  assert.equal(account.passwordReset.delivered, true);
  assert.equal(account.passwordReset.expiresAt - time, 600000);
  assert.notEqual(account.passwordReset.digest, sent[0].otp);
  assert.ok(!JSON.stringify(eligible.body).includes(sent[0].otp));
  assert.ok(!Object.hasOwn(account.passwordReset, 'otp'));
});

test('unknown student email is rejected without sending mail or creating an account', async () => {
  const result = await invoke(handlers.request, { email: 'omar.mahmmoudahmed@student.guc.edu.eg' });
  assert.equal(result.statusCode, 400);
  assert.match(result.body.message, /^Invalid email\./);
  assert.equal(sent.length, 0);
  assert.equal(records.Student.length, 0);
  assert.equal(records.User.length, 0);
});

test('all five roles reset; old password and old JWTs fail, new JWT version works', async () => {
  for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    records.User.length = records.Student.length = 0;
    const account = await addAccount(role);
    const oldToken = jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
    await invoke(handlers.request, { email: account.email }, role);
    const res = await invoke(handlers.confirm, { email: account.email, otp: sent.at(-1).otp, newPassword }, role);
    assert.equal(res.statusCode, 200); assert.equal(account.authVersion, 1);
    assert.ok(account.passwordReset.consumedAt);
    assert.equal(await comparePassword('Old Password 123', account.passwordHash), false);
    assert.equal(await comparePassword(newPassword, account.passwordHash), true);
    assert.equal(await comparePassword(newPassword.trim(), account.passwordHash), false);
    const old = response();
    await requireAuth({ headers: { authorization: `Bearer ${oldToken}` } }, old, () => assert.fail('Old token accepted'));
    assert.equal(old.statusCode, 401);
    const loggedIn = await invoke(login, { email: account.email, password: newPassword });
    assert.equal(jwt.decode(loggedIn.body.token).authVersion, 1);
    let accepted = false;
    await requireAuth({ headers: { authorization: `Bearer ${loggedIn.body.token}` } }, response(), (error) => { assert.ifError(error); accepted = true; });
    assert.equal(accepted, true);
    time = new Date(time.getTime() + 60000);
  }
});

test('resend cooldown and replacement invalidate earlier codes', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const oldChallenge = structuredClone(account.passwordReset);
  const oldOtp = sent[0].otp;
  await invoke(handlers.request, { email: account.email });
  assert.equal(sent.length, 1);
  time = new Date(time.getTime() + 60000);
  await invoke(handlers.request, { email: account.email });
  assert.notEqual(account.passwordReset.challengeId, oldChallenge.challengeId);
  // Random OTPs could coincide; force a distinct code for this negative check.
  const wrongOtp = sent[1].otp === oldOtp ? 'not-six-digits' : oldOtp;
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: wrongOtp, newPassword })).statusCode, 400);
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: sent[1].otp, newPassword })).statusCode, 200);
});

test('expired and exhausted challenges cannot change a password', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const correct = sent[0].otp;
  const wrong = correct === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await invoke(handlers.confirm, { email: account.email, otp: wrong, newPassword })).statusCode, 400);
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: correct, newPassword })).statusCode, 400);
  time = new Date(time.getTime() + 60000);
  await invoke(handlers.request, { email: account.email });
  time = new Date(time.getTime() + 600000);
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: sent.at(-1).otp, newPassword })).statusCode, 400);
  assert.equal(account.authVersion, undefined);
});

test('concurrent correct confirmations consume once and reject reuse', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const body = { email: account.email, otp: sent[0].otp, newPassword };
  const results = await Promise.all([invoke(handlers.confirm, body), invoke(handlers.confirm, body)]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 400]);
  assert.equal(account.authVersion, 1);
  assert.equal((await invoke(handlers.confirm, body)).statusCode, 400);
});

test('concurrent wrong codes cannot exceed five attempts; deactivation blocks reset', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const wrong = sent[0].otp === '000000' ? '111111' : '000000';
  const results = await Promise.all(Array.from({ length: 8 }, () => invoke(handlers.confirm,
    { email: account.email, otp: wrong, newPassword })));
  assert.ok(results.every((res) => res.statusCode === 400));
  assert.equal(account.passwordReset.attempts, 5);
  time = new Date(time.getTime() + 60000);
  await invoke(handlers.request, { email: account.email });
  account.accountStatus = 'INACTIVE';
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: sent.at(-1).otp, newPassword })).statusCode, 400);
  assert.equal(account.authVersion, undefined);
});

test('resending during confirmation cannot consume the replacement challenge', async () => {
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const oldId = account.passwordReset.challengeId;
  const confirmation = invoke(handlers.confirm, { email: account.email, otp: sent[0].otp, newPassword });
  await new Promise((resolve) => setImmediate(resolve));
  time = new Date(time.getTime() + 60000);
  await invoke(handlers.request, { email: account.email });
  assert.notEqual(account.passwordReset.challengeId, oldId);
  assert.equal((await confirmation).statusCode, 400);
  assert.equal(account.passwordReset.consumedAt, null);
  assert.equal(account.authVersion, undefined);
});

test('rate limits persist by account and IP and recover at the next window', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await invoke(handlers.request, { email: 'unknown@guc.edu.eg' }, `ip${i}`)).statusCode, 400);
  assert.equal((await invoke(handlers.request, { email: 'unknown@guc.edu.eg' }, 'new-ip')).statusCode, 429);
  counters.clear();
  for (let i = 0; i < 20; i++) assert.equal((await invoke(handlers.request, { email: `unknown${i}@guc.edu.eg` })).statusCode, 400);
  const limited = await invoke(handlers.request, { email: 'another@guc.edu.eg' });
  assert.equal(limited.statusCode, 429); assert.ok(limited.headers['Retry-After']);
  time = new Date(time.getTime() + 3600000);
  assert.equal((await invoke(handlers.request, { email: 'another@guc.edu.eg' })).statusCode, 400);
  for (let i = 0; i < 100; i++) await invoke(handlers.confirm, { email: 'unknown@guc.edu.eg', otp: '123456', newPassword });
  assert.equal((await invoke(handlers.confirm, { email: 'unknown@guc.edu.eg', otp: '123456', newPassword })).statusCode, 429);
});

test('delivery failure cannot confirm and can retry after cooldown', async () => {
  const account = await addAccount(); failMail = true;
  const failed = await invoke(handlers.request, { email: account.email });
  const unknown = await invoke(handlers.request, { email: 'unknown@guc.edu.eg' });
  assert.equal(failed.statusCode, 200);
  assert.equal(unknown.statusCode, 400);
  assert.equal(account.passwordReset.delivered, false);
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: '123456', newPassword })).statusCode, 400);
  failMail = false; time = new Date(time.getTime() + 60000);
  await invoke(handlers.request, { email: account.email });
  assert.equal((await invoke(handlers.confirm, { email: account.email, otp: sent[0].otp, newPassword })).statusCode, 200);
});

test('validation, missing config and failed atomic update do not change credentials', async () => {
  assert.equal((await invoke(handlers.request, { email: 'owner@example.com' })).statusCode, 400);
  assert.equal((await invoke(handlers.confirm, { email: 'owner@guc.edu.eg', otp: '123456', newPassword: 'short' })).statusCode, 400);
  assert.equal((await invoke(handlers.confirm, { email: 'owner@guc.edu.eg', otp: '123456', newPassword: 'x'.repeat(73) })).statusCode, 400);
  const account = await addAccount();
  await invoke(handlers.request, { email: account.email });
  const originalHash = account.passwordHash;
  failWrite = true;
  const failed = await invoke(handlers.confirm, { email: account.email, otp: sent[0].otp, newPassword });
  assert.ok(failed.error); assert.equal(account.passwordHash, originalHash); assert.equal(account.passwordReset.consumedAt, null);
  const unavailable = createPasswordResetHandlers({ getConfig: () => getPasswordResetConfig({}) });
  const result = await invoke(unavailable.request, { email: account.email });
  assert.equal(result.statusCode, 503); assert.match(result.body.message, /temporarily unavailable/);
});

test('HTTP routes allow unauthenticated reset and return safe JSON', async () => {
  const account = await addAccount();
  const app = express(); app.use(express.json()); app.use('/api/auth', authRoutes); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api/auth/password-reset`;
  const post = (path, body) => fetch(`${base}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const unknown = await post('request', { email: 'unknown@student.guc.edu.eg' });
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).message, /^Invalid email\./);
    assert.equal(sent.length, 0);
    assert.equal((await post('request', { email: account.email })).status, 200);
    assert.equal((await post('confirm', { email: account.email, otp: sent[0].otp, newPassword })).status, 200);
    failWrite = true;
    const failed = await post('confirm', { email: account.email, otp: sent[0].otp, newPassword });
    assert.ok(!JSON.stringify(await failed.json()).includes('private'));
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});

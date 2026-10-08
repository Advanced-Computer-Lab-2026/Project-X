import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { login } from '../src/controllers/authController.js';
import { User } from '../src/models/User.js';
import { Student } from '../src/models/Student.js';
import { hashPassword } from '../src/utils/password.js';
import jwt from 'jsonwebtoken';
import { randomBytes } from 'node:crypto';
import express from 'express';
import { once } from 'node:events';
import authRoutes from '../src/routes/auth.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const originalUserFind = User.findOne;
const originalStudentFind = Student.findOne;
let passwordHash;
before(async () => {
  passwordHash = await hashPassword(' Password with spaces ');
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
});
afterEach(() => {
  User.findOne = originalUserFind;
  Student.findOne = originalStudentFind;
});

async function invoke(body) {
  const result = { status: 200, nextCalls: 0 };
  const res = {
    locals: {},
    status(code) { result.status = code; return this; },
    json(value) { result.body = value; return this; },
  };
  await login({ body }, res, (error) => { result.nextCalls++; result.error = error; });
  return { ...result, locals: res.locals };
}

function stub(Model, account, expectedEmail) {
  if (account) {
    account._id ??= '64b000000000000000000001';
    account.fullName ??= 'Test Account';
  }
  Model.findOne = (query) => {
    assert.deepEqual(query, { email: expectedEmail });
    return { select(selection) { assert.equal(selection, '+passwordHash'); return Promise.resolve(account); } };
  };
}

test('rejects missing, non-text, empty and malformed input without querying MongoDB', async () => {
  User.findOne = Student.findOne = () => { throw new Error('Unexpected database query'); };
  for (const body of [undefined, {}, { email: 7, password: 'x' }, { email: 'x@guc.edu.eg', password: {} },
    { email: ' ', password: 'x' }, { email: 'x@guc.edu.eg', password: '' },
    { email: 'x@example.com', password: 'x' }, { email: 'x@@guc.edu.eg', password: 'x' }]) {
    const result = await invoke(body);
    assert.equal(result.status, 400);
    assert.equal(result.nextCalls, 0);
    assert.ok(result.body.message);
  }
});

test('normalizes staff email and preserves password whitespace', async () => {
  const account = { passwordHash, role: 'ADVISOR', email: 'advisor@guc.edu.eg', accountStatus: 'ACTIVE' };
  stub(User, account, 'advisor@guc.edu.eg');
  Student.findOne = () => { throw new Error('Wrong collection'); };
  const result = await invoke({ email: ' Advisor@GUC.EDU.EG ', password: ' Password with spaces ', role: 'ADMINISTRATOR' });
  assert.equal(result.nextCalls, 0);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.body.user, { id: account._id, fullName: account.fullName, email: account.email, role: 'ADVISOR' });
  const payload = jwt.verify(result.body.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  assert.equal(payload.id, account._id);
  assert.equal(payload.role, 'ADVISOR');
  assert.equal(payload.exp - payload.iat, 3600);
  assert.equal(payload.passwordHash, undefined);
  assert.equal(result.body.user.passwordHash, undefined);
});

test('looks up student credentials in Student, not User', async () => {
  const account = { passwordHash, role: 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: 'ACTIVE' };
  stub(Student, account, 'student@student.guc.edu.eg');
  User.findOne = () => { throw new Error('Wrong collection'); };
  const result = await invoke({ email: 'student@student.guc.edu.eg', password: ' Password with spaces ' });
  assert.equal(result.body.user.id, account._id);
  assert.equal(result.nextCalls, 0);
  assert.equal(result.error, undefined);
});

test('unknown accounts and wrong passwords return identical errors', async () => {
  stub(User, null, 'advisor@guc.edu.eg');
  const missing = await invoke({ email: 'advisor@guc.edu.eg', password: 'wrong' });
  stub(User, { passwordHash }, 'advisor@guc.edu.eg');
  const wrong = await invoke({ email: 'advisor@guc.edu.eg', password: 'wrong' });
  assert.equal(missing.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(missing.body, wrong.body);
  assert.equal(wrong.nextCalls, 0);
  assert.equal(wrong.locals.loginAccount, undefined);
});

test('database failures are passed to error handling without exposing credentials', async () => {
  const failure = new Error('Database unavailable');
  User.findOne = () => ({ select: () => Promise.reject(failure) });
  const result = await invoke({ email: 'advisor@guc.edu.eg', password: 'private' });
  assert.equal(result.error, failure);
  assert.equal(result.nextCalls, 1);
  assert.equal(result.body, undefined);
  assert.equal(result.locals.loginAccount, undefined);
});

test('all five active roles pass credential and account restrictions', async () => {
  for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    const student = role.endsWith('_STUDENT');
    const email = student ? 'student@student.guc.edu.eg' : 'staff@guc.edu.eg';
    stub(student ? Student : User, { email, role, passwordHash, accountStatus: 'ACTIVE' }, email);
    const result = await invoke({ email, password: ' Password with spaces ' });
    assert.equal(result.nextCalls, 0);
    assert.equal(result.error, undefined);
    assert.equal(result.body.user.role, role);
    assert.equal(jwt.verify(result.body.token, process.env.JWT_SECRET).role, role);
  }
});

test('login route returns JWTs and safe JSON errors over HTTP', async () => {
  const app = express();
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/auth', authRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/auth/login`;
  const post = (body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  try {
    stub(User, { email: 'staff@guc.edu.eg', role: 'ADVISOR', accountStatus: 'ACTIVE', passwordHash }, 'staff@guc.edu.eg');
    const success = await post(JSON.stringify({ email: 'staff@guc.edu.eg', password: ' Password with spaces ' }));
    assert.equal(success.status, 200);
    const data = await success.json();
    assert.equal(jwt.verify(data.token, process.env.JWT_SECRET).role, 'ADVISOR');
    assert.deepEqual(Object.keys(data.user).sort(), ['email', 'fullName', 'id', 'role']);
    const wrong = await post(JSON.stringify({ email: 'staff@guc.edu.eg', password: 'wrong' }));
    assert.equal(wrong.status, 401);
    assert.equal((await wrong.json()).token, undefined);
    const malformed = await post('{invalid');
    assert.equal(malformed.status, 400);
    assert.match((await malformed.json()).message, /Invalid JSON/);
    const oversized = await post(JSON.stringify({ email: 'staff@guc.edu.eg', password: 'x'.repeat(110000) }));
    assert.equal(oversized.status, 413);
    const unavailable = new Error('private database details');
    unavailable.name = 'MongoNetworkError';
    User.findOne = () => ({ select: () => Promise.reject(unavailable) });
    const failed = await post(JSON.stringify({ email: 'staff@guc.edu.eg', password: 'x' }));
    assert.equal(failed.status, 503);
    assert.ok(!JSON.stringify(await failed.json()).includes('private database details'));
    User.findOne = () => ({ select: () => Promise.reject(new Error('private signing or database error')) });
    const unexpected = await post(JSON.stringify({ email: 'staff@guc.edu.eg', password: 'x' }));
    assert.equal(unexpected.status, 500);
    assert.ok(!JSON.stringify(await unexpected.json()).includes('private signing or database error'));
    assert.equal((await fetch(url.replace('/login', '/register'), { method: 'POST' })).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('inactive, missing and unknown account statuses block staff and students', async () => {
  for (const student of [false, true]) {
    const email = student ? 'student@student.guc.edu.eg' : 'staff@guc.edu.eg';
    for (const accountStatus of ['INACTIVE', undefined, 'UNKNOWN']) {
      stub(student ? Student : User, { email, role: student ? 'ADVISING_STUDENT' : 'ADVISOR', passwordHash, accountStatus }, email);
      const result = await invoke({ email, password: ' Password with spaces ' });
      assert.equal(result.status, 403);
      assert.equal(result.nextCalls, 0);
      assert.equal(result.locals.loginAccount, undefined);
      assert.match(result.body.message, /Contact an Administrator/);
    }
  }
});

test('rejects stored role/domain mismatches even when credentials match', async () => {
  for (const student of [false, true]) {
    const email = student ? 'student@student.guc.edu.eg' : 'staff@guc.edu.eg';
    const Model = student ? Student : User;
    for (const patch of [{ role: student ? 'ADVISOR' : 'ADVISING_STUDENT' }, { role: 'UNKNOWN' },
      { email: 'wrong@example.com' }, { email: undefined }]) {
      stub(Model, { email, role: student ? 'ADVISING_STUDENT' : 'ADVISOR', accountStatus: 'ACTIVE', passwordHash, ...patch }, email);
      const result = await invoke({ email, password: ' Password with spaces ' });
      assert.equal(result.status, 403);
      assert.equal(result.nextCalls, 0);
      assert.equal(result.locals.loginAccount, undefined);
      assert.match(result.body.message, /Contact an Administrator/);
    }
  }
});

import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import express from 'express';
import { once } from 'node:events';
import { requireAuth, requireRoles, requireAdvisingMembership } from '../middleware/auth.js';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { RevokedToken } from '../models/RevokedToken.js';
import authRoutes from '../routes/auth.js';
import { errorHandler } from '../middleware/errorHandler.js';

const id = '64b000000000000000000001';
const originalUserFind = User.findById;
const originalStudentFind = Student.findById;
const originalRevokedExists = RevokedToken.exists;
before(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h'; RevokedToken.exists = async () => null; });
after(() => { RevokedToken.exists = originalRevokedExists; });
afterEach(() => { User.findById = originalUserFind; Student.findById = originalStudentFind; });
const token = (payload = { id, role: 'ADVISOR' }, options = { expiresIn: '1h' }) => jwt.sign(payload, process.env.JWT_SECRET, options);
function stub(Model, account) {
  Model.findById = (value) => {
    assert.equal(value, id);
    return { select: (selection) => {
      assert.equal(selection, 'fullName email role accountStatus authVersion advisingStatus');
      return Promise.resolve(account);
    } };
  };
}
async function invoke(authorization) {
  const req = { headers: { authorization } };
  const result = { status: 200, nextCalls: 0 };
  const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
  await requireAuth(req, res, (error) => { result.nextCalls++; result.error = error; });
  return { ...result, user: req.user, auth: req.auth };
}

test('rejects missing/malformed, expired, tampered and invalid-identity tokens without database access', async () => {
  User.findById = Student.findById = () => { throw new Error('Unexpected lookup'); };
  const signed = token();
  const tampered = `${signed.slice(0, -10)}abcdefghij`;
  for (const header of [undefined, '', `Basic ${signed}`, `Bearer ${signed} extra`, 'Bearer bad',
    `Bearer ${token(undefined, { expiresIn: '-1h' })}`, `Bearer ${tampered}`,
    `Bearer ${token({ id: 'bad', role: 'ADVISOR' })}`, `Bearer ${token({ id, role: 'UNKNOWN' })}`,
    `Bearer ${token({ id, role: 'ADVISOR' }, {})}`]) {
    const result = await invoke(header);
    assert.equal(result.status, 401);
    assert.equal(result.nextCalls, 0);
    assert.equal(result.user, undefined);
  }
});

test('supports all five roles and loads their current database identity from the correct collection', async () => {
  for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
    const student = role.endsWith('_STUDENT');
    const account = { _id: id, role, fullName: 'Current Name', email: student ? 's@student.guc.edu.eg' : 's@guc.edu.eg', accountStatus: 'ACTIVE' };
    (student ? User : Student).findById = () => { throw new Error('Wrong collection'); };
    stub(student ? Student : User, account);
    const result = await invoke(`Bearer ${token({ id, role })}`);
    assert.equal(result.nextCalls, 1);
    assert.equal(result.error, undefined);
    assert.equal(result.user.fullName, 'Current Name');
    assert.equal(result.user.role, role);
    assert.equal(result.user.passwordHash, undefined);
    assert.equal(result.auth.id, id);
    assert.equal(result.auth.role, role);
    assert.equal(result.auth.identityType, student ? 'Student' : 'User');
    assert.match(result.auth.tokenId, /^sha256:/);
    assert.ok(result.auth.expiresAt instanceof Date);
    assert.equal(result.auth.identity, result.user);
  }
  stub(User, { _id: id, role: 'COORDINATOR', fullName: 'Updated', email: 'c@guc.edu.eg', accountStatus: 'ACTIVE' });
  assert.equal((await invoke(`Bearer ${token({ id, role: 'ADVISOR' })}`)).user.role, 'COORDINATOR');
});

test('rejects deleted, deactivated and inconsistent accounts', async () => {
  for (const account of [null, { accountStatus: 'INACTIVE' }, { accountStatus: undefined },
    { accountStatus: 'ACTIVE', role: 'ADVISING_STUDENT', email: 's@guc.edu.eg' },
    { accountStatus: 'ACTIVE', role: 'ADVISOR', email: 's@student.guc.edu.eg' }]) {
    stub(User, account);
    const result = await invoke(`Bearer ${token()}`);
    assert.equal(result.status, account ? 403 : 401);
    assert.equal(result.nextCalls, 0);
    assert.equal(result.user, undefined);
  }
});

test('forwards database failures instead of reporting an invalid token', async () => {
  const error = new Error('Database failure');
  User.findById = () => ({ select: () => Promise.reject(error) });
  const result = await invoke(`Bearer ${token()}`);
  assert.equal(result.error, error);
  assert.equal(result.nextCalls, 1);
});


test('role guards read the identity populated by requireAuth', () => {
  const invokeGuard = (auth, allowed) => {
    const result = { status: 200, nextCalls: 0 };
    const req = { auth };
    const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
    requireRoles(...allowed)(req, res, () => { result.nextCalls++; });
    return result;
  };
  const coordinator = { id, role: 'COORDINATOR' };
  assert.equal(invokeGuard(coordinator, ['COORDINATOR', 'ADMINISTRATOR']).nextCalls, 1);
  const denied = invokeGuard({ id, role: 'ADVISOR' }, ['COORDINATOR', 'ADMINISTRATOR']);
  assert.equal(denied.status, 403);
  assert.equal(denied.nextCalls, 0);
});

test('removed advisors are denied advising membership while legacy advisors remain compatible', () => {
  const check = (advisingStatus) => {
    const result = { status: 200, nextCalls: 0 };
    const req = { auth: { role: 'ADVISOR', advisingStatus } };
    const res = { status(code) { result.status = code; return this; }, json(body) { result.body = body; return this; } };
    requireAdvisingMembership(req, res, () => { result.nextCalls++; });
    return result;
  };
  assert.equal(check('ACTIVE').nextCalls, 1);
  assert.equal(check(undefined).nextCalls, 1);
  const removed = check('REMOVED');
  assert.equal(removed.status, 403);
  assert.equal(removed.body.error.code, 'ADVISOR_MEMBERSHIP_REMOVED');
});
test('/auth/me is protected and returns safe current identity over HTTP', async () => {
  const app = express();
  app.use('/api/auth', authRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/api/auth/me`;
  try {
    assert.equal((await fetch(url)).status, 401);
    stub(User, { _id: id, fullName: 'Current Advisor', email: 'a@guc.edu.eg', role: 'ADVISOR', accountStatus: 'ACTIVE' });
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token()}` } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { user: { id, fullName: 'Current Advisor', email: 'a@guc.edu.eg', role: 'ADVISOR' } });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

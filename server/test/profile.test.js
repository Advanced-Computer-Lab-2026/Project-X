import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { RevokedToken } from '../models/RevokedToken.js';
import authRoutes from '../routes/auth.js';
import { errorHandler } from '../middleware/errorHandler.js';

const id = '64b000000000000000000001';
const otherId = '64b000000000000000000002';
const originals = [User.findById, Student.findById, RevokedToken.exists];
before(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
});
afterEach(() => { [User.findById, Student.findById, RevokedToken.exists] = originals; });

async function withServer(run) {
  const app = express();
  app.use('/api/auth', authRoutes);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}/api/auth`); }
  finally {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

function stubAccount(role, { advisor = null, missingProfile = false, failProfile = false } = {}) {
  const isStudent = role.endsWith('_STUDENT');
  const account = { _id: id, fullName: 'Current database name',
    email: isStudent ? 'owner@student.guc.edu.eg' : 'owner@guc.edu.eg', role,
    accountStatus: 'ACTIVE', passwordHash: 'must-not-leak', studentId: '64-12345',
    type: role === 'ADVISING_STUDENT' ? 'Advising' : 'Normal', major: 'CS', semester: 6,
    standing: 'Good Academic Standing', workflowStatus: 'Draft', advisor };
  RevokedToken.exists = async () => null;
  const Model = isStudent ? Student : User;
  (isStudent ? User : Student).findById = () => assert.fail('Wrong account collection');
  Model.findById = (target) => {
    assert.equal(target, id, 'Must use authenticated ID, never query/body target');
    return { select(selection) {
      assert.ok(!selection.includes('password'));
      if (selection === 'fullName email role accountStatus authVersion advisingStatus') return Promise.resolve(account);
      assert.ok(isStudent);
      return { populate(path, fields) {
        assert.equal(path, 'advisor');
        assert.equal(fields, 'fullName email -_id');
        return { lean: async () => {
          if (failProfile) throw new Error('private database error');
          return missingProfile ? null : account;
        } };
      } };
    } };
  };
  return account;
}
const headers = (role) => ({ Authorization: `Bearer ${jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });

test('profile is protected, current, self-only and safe for all five roles; me stays compatible', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/profile`)).status, 401);
    for (const role of ['ADVISOR', 'COORDINATOR', 'ADMINISTRATOR', 'NORMAL_STUDENT', 'ADVISING_STUDENT']) {
      const account = stubAccount(role, { advisor: { fullName: 'Assigned Advisor', email: 'advisor@guc.edu.eg', passwordHash: 'private', role: 'ADVISOR' } });
      const response = await fetch(`${base}/profile?id=${otherId}&userId=${otherId}`, { headers: headers(role) });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const common = { id, fullName: account.fullName, email: account.email, role };
      const expected = role.endsWith('_STUDENT') ? { ...common, studentId: account.studentId,
        type: account.type, major: account.major, semester: account.semester, standing: account.standing,
        advisor: { fullName: 'Assigned Advisor', email: 'advisor@guc.edu.eg' }, workflowStatus: account.workflowStatus } : common;
      assert.deepEqual(await response.json(), { user: expected });
      assert.deepEqual(await (await fetch(`${base}/me`, { headers: headers(role) })).json(), { user: common });
      assert.equal((await fetch(`${base}/profile/${otherId}`, { headers: headers(role) })).status, 404);
      assert.equal((await fetch(`${base}/profile`, { method: 'PATCH', headers: headers(role) })).status, 404);
    }
  });
});

test('student profile supports absent advisor and reads changed academic/workflow values', async () => {
  await withServer(async (base) => {
    const account = stubAccount('ADVISING_STUDENT');
    const get = async () => (await (await fetch(`${base}/profile`, { headers: headers(account.role) })).json()).user;
    assert.equal((await get()).advisor, null);
    account.semester = 7;
    account.workflowStatus = 'Ready for Student Review';
    const updated = await get();
    assert.equal(updated.semester, 7);
    assert.equal(updated.workflowStatus, 'Ready for Student Review');
  });
});

test('missing profile and database failures return safe actionable errors', async () => {
  await withServer(async (base) => {
    stubAccount('NORMAL_STUDENT', { missingProfile: true });
    assert.equal((await fetch(`${base}/profile`, { headers: headers('NORMAL_STUDENT') })).status, 401);
    stubAccount('NORMAL_STUDENT', { failProfile: true });
    const response = await fetch(`${base}/profile`, { headers: headers('NORMAL_STUDENT') });
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.match(body.message, /try again/);
    assert.ok(!JSON.stringify(body).includes('private database error'));
  });
});

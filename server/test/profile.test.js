import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import jwt from 'jsonwebtoken';
import { User } from '../models/User.js';
import { Student } from '../models/Student.js';
import { RevokedToken } from '../models/RevokedToken.js';
import AcademicTerm from '../models/AcademicTerm.js';
import ScheduleSwapRequest from '../models/ScheduleSwapRequest.js';
import StudentSchedule from '../models/StudentSchedule.js';
import authRoutes from '../routes/auth.js';
import { errorHandler } from '../middleware/errorHandler.js';

const id = '64b000000000000000000001';
const otherId = '64b000000000000000000002';
const originals = [User.findById, Student.findById, RevokedToken.exists, AcademicTerm.findById, StudentSchedule.findOne, ScheduleSwapRequest.findOne];
before(() => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '1h';
});
afterEach(() => { [User.findById, Student.findById, RevokedToken.exists, AcademicTerm.findById, StudentSchedule.findOne, ScheduleSwapRequest.findOne] = originals; });

function stubTerm({ missing = false, fail = false, assigned = false, swapStatus = null } = {}) {
  AcademicTerm.findById = (target) => {
    assert.equal(target, otherId);
    return { select: () => ({ lean: async () => {
      if (fail) throw new Error('private term database error');
      return missing ? null : { _id: otherId, name: 'Winter' };
    } }) };
  };
  StudentSchedule.findOne = (filter) => {
    assert.deepEqual(filter, { student: id, academicTerm: otherId });
    return { select: () => ({ lean: async () => assigned ? { _id: otherId } : null }) };
  };
  ScheduleSwapRequest.findOne = filter => {
    assert.deepEqual(filter, { requester: id, academicTerm: otherId });
    return { sort: () => ({ select: () => ({ lean: async () => swapStatus ? { status: swapStatus } : null }) }) };
  };
}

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
        advisor: { fullName: 'Assigned Advisor', email: 'advisor@guc.edu.eg' }, workflowStatus: null, academicTerm: null } : common;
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
    stubTerm();
    const get = async () => (await (await fetch(`${base}/profile?academicTermId=${otherId}`, { headers: headers(account.role) })).json()).user;
    assert.equal((await get()).advisor, null);
    account.semester = 7;
    account.workflowStatus = 'Ready for Student Review';
    const updated = await get();
    assert.equal(updated.semester, 7);
    assert.equal(updated.workflowStatus, 'Ready for Student Review');
  });
});

test('profile reads selected-term assignment only for the authenticated student', async () => {
  await withServer(async (base) => {
    const account = stubAccount('NORMAL_STUDENT');
    stubTerm({ assigned: true });
    const url = `${base}/profile?academicTermId=${otherId}&studentId=${otherId}&id=${otherId}`;
    const get = async () => (await (await fetch(url, { headers: headers(account.role) })).json()).user;
    const assigned = await get();
    assert.equal(assigned.id, id);
    assert.equal(assigned.workflowStatus, 'Schedule Assigned');
    assert.deepEqual(assigned.academicTerm, { id: otherId, name: 'Winter' });
    for (const [swapStatus, label] of [['Open', 'Swap Request Open'], ['Completed', 'Swap Completed'],
      ['Withdrawn', 'Swap Withdrawn'], ['Expired', 'Swap Expired']]) {
      stubTerm({ assigned: true, swapStatus });
      assert.equal((await get()).workflowStatus, label);
    }
    account.workflowStatus = 'Schedule Assigned';
    stubTerm();
    assert.equal((await get()).workflowStatus, null);
  });
});

test('profile validates supplied terms, ignores them for staff, and hides database errors', async () => {
  await withServer(async (base) => {
    stubAccount('NORMAL_STUDENT');
    for (const query of ['academicTermId=', 'academicTermId=invalid', `academicTermId=${otherId}&academicTermId=${id}`]) {
      const response = await fetch(`${base}/profile?${query}`, { headers: headers('NORMAL_STUDENT') });
      assert.equal(response.status, 400);
      assert.match((await response.json()).message, /Choose a term/);
    }
    stubTerm({ missing: true });
    const url = `${base}/profile?academicTermId=${otherId}`;
    assert.equal((await fetch(url, { headers: headers('NORMAL_STUDENT') })).status, 404);
    stubTerm({ fail: true });
    const response = await fetch(url, { headers: headers('NORMAL_STUDENT') });
    assert.equal(response.status, 500);
    assert.ok(!JSON.stringify(await response.json()).includes('private term database error'));
    stubAccount('ADVISOR');
    AcademicTerm.findById = () => assert.fail('Staff profiles must not query academic terms');
    assert.equal((await fetch(url, { headers: headers('ADVISOR') })).status, 200);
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

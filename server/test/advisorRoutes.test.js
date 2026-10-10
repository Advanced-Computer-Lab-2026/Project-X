import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import express from 'express';
import { once } from 'node:events';
import advisorRoutes from '../src/routes/advisorRoutes.js';
import studentRoutes from '../src/routes/studentRoutes.js';
import { User } from '../models/User.js';
import { RevokedToken } from '../models/RevokedToken.js';
const originalRevokedExists = RevokedToken.exists;
before(() => { RevokedToken.exists = async () => null; });
after(() => { RevokedToken.exists = originalRevokedExists; });
import { Student } from '../models/Student.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../src/models/Notification.js';
import { errorHandler } from '../middleware/errorHandler.js';

const coordinatorId = '64b000000000000000000021';
const otherCoordinatorId = '64b000000000000000000022';
const advisorOneId = '64b000000000000000000023';
const advisorTwoId = '64b000000000000000000024';
const advisingStudentId = '64b000000000000000000025';
const original = {
  userFindById: User.findById, userFindOne: User.findOne,
  studentFindById: Student.findById, studentAggregate: Student.aggregate,
  eventCreate: ActivityEvent.create, notificationCreate: Notification.create,
};
const smtpKeys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_SECURE', 'EMAIL_FROM'];
const savedEnv = Object.fromEntries(smtpKeys.map((key) => [key, process.env[key]]));

before(() => { process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h'; });
afterEach(() => {
  User.findById = original.userFindById; User.findOne = original.userFindOne;
  Student.findById = original.studentFindById; Student.aggregate = original.studentAggregate;
  ActivityEvent.create = original.eventCreate; Notification.create = original.notificationCreate;
  for (const key of smtpKeys) {
    if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key];
  }
});

const token = (role = 'COORDINATOR', id = coordinatorId) => jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
const headers = (role = 'COORDINATOR', id = coordinatorId) => ({ Authorization: `Bearer ${token(role, id)}` });
function setActorLookup() {
  User.findById = (id) => ({ select: () => Promise.resolve({ _id: id, fullName: 'Test actor', email: 'actor@guc.edu.eg', role: id === coordinatorId || id === otherCoordinatorId ? 'COORDINATOR' : 'ADVISOR', accountStatus: 'ACTIVE' }) });
}
function installNotificationStub() {
  for (const key of smtpKeys) delete process.env[key];
  const notices = [];
  Notification.create = async (value) => {
    const notice = { ...value, async save() { notice.saved = true; } };
    notices.push(notice); return notice;
  };
  return notices;
}
async function serve(run) {
  const app = express(); app.use(express.json()); app.use('/api/coordinator/advisors', advisorRoutes); app.use('/api/students', studentRoutes); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  try { await run(`http://127.0.0.1:${server.address().port}/api`); }
  finally { server.closeAllConnections(); await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}
function makeAdvisor(id, email, status = 'REMOVED', accountStatus = 'ACTIVE') {
  return { _id: id, fullName: id === advisorOneId ? 'Dr. Amina Saleh' : 'Dr. Samir Nabil', email, role: 'ADVISOR', advisingStatus: status, accountStatus, async save() { this.persisted = true; } };
}
function makeStudent() {
  return {
    _id: advisingStudentId, type: 'Advising', advisor: null, workflowStatus: 'Pending Approval',
    preferences: [{ category: 'Preferred Day', value: 'Monday', priority: 1 }], pendingRequestType: 'Slot Change',
    schedule: ['kept'], requests: ['kept'], async save() { this.persisted = true; },
  };
}

test('FR-11 validates advisor email, existing account, activity, and duplicate membership', async () => {
  setActorLookup();
  const removedAdvisor = makeAdvisor(advisorOneId, 'amina.saleh@guc.edu.eg');
  User.findOne = async (filter) => {
    if (filter.email === removedAdvisor.email) return removedAdvisor;
    if (filter.email === 'inactive@guc.edu.eg') return makeAdvisor(advisorOneId, filter.email, 'REMOVED', 'INACTIVE');
    if (filter.email === 'active@guc.edu.eg') return makeAdvisor(advisorOneId, filter.email, 'ACTIVE');
    return null;
  };
  await serve(async (base) => {
    const bad = await fetch(`${base}/coordinator/advisors`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'person@example.com' }) });
    assert.equal(bad.status, 400); assert.equal((await bad.json()).error.code, 'INVALID_GUC_EMAIL');
    for (const email of ['unknown@guc.edu.eg', 'inactive@guc.edu.eg', 'active@guc.edu.eg']) {
      const response = await fetch(`${base}/coordinator/advisors`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      assert.equal(response.status, email.startsWith('unknown') ? 404 : 409);
    }
  });
});

test('FR-11 adds a removed advisor once, records history, and reports unavailable SMTP', async () => {
  setActorLookup(); const notices = installNotificationStub();
  const advisor = makeAdvisor(advisorOneId, 'amina.saleh@guc.edu.eg'); let event;
  User.findOne = async () => advisor;
  ActivityEvent.create = async (value) => { event = value; return value; };
  await serve(async (base) => {
    const response = await fetch(`${base}/coordinator/advisors`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ email: advisor.email }) });
    assert.equal(response.status, 201); const payload = await response.json();
    assert.equal(payload.data.advisor.advisingStatus, 'ACTIVE'); assert.equal(payload.data.notification.sent, false);
    assert.match(payload.data.notification.message, /SMTP/i);
    assert.equal(advisor.persisted, true); assert.equal(event.action, 'ADVISOR_ADDED');
    assert.equal(notices.length, 1); assert.equal(notices[0].status, 'FAILED'); assert.equal(notices[0].errorCode, 'SMTP_NOT_CONFIGURED');
    const duplicate = await fetch(`${base}/coordinator/advisors`, { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ email: advisor.email }) });
    assert.equal(duplicate.status, 409); assert.equal((await duplicate.json()).error.code, 'ADVISOR_ALREADY_MEMBER');
  });
});

test('FR-12 removes membership but preserves the advisor account and historical assignments', async () => {
  setActorLookup(); const notices = installNotificationStub();
  const advisor = makeAdvisor(advisorOneId, 'amina.saleh@guc.edu.eg', 'ACTIVE'); let event;
  User.findOne = async () => advisor;
  ActivityEvent.create = async (value) => { event = value; return value; };
  await serve(async (base) => {
    const response = await fetch(`${base}/coordinator/advisors?email=${encodeURIComponent(advisor.email)}`, { method: 'DELETE', headers: headers() });
    assert.equal(response.status, 200); const payload = await response.json();
    assert.equal(payload.data.advisor.advisingStatus, 'REMOVED'); assert.equal(payload.data.notification.sent, false);
    assert.equal(advisor.accountStatus, 'ACTIVE'); assert.equal(advisor.role, 'ADVISOR');
    assert.equal(event.action, 'ADVISOR_REMOVED'); assert.equal(notices[0].eventType, 'ADVISOR_REMOVED');
    const duplicate = await fetch(`${base}/coordinator/advisors?email=${encodeURIComponent(advisor.email)}`, { method: 'DELETE', headers: headers() });
    assert.equal(duplicate.status, 409); assert.equal((await duplicate.json()).error.code, 'ADVISOR_NOT_MEMBER');
  });
});

test('FR-14 assigns and reassigns only advisor reference, preserving schedules and requests', async () => {
  setActorLookup(); const record = makeStudent(); const events = [];
  const first = makeAdvisor(advisorOneId, 'amina.saleh@guc.edu.eg', 'ACTIVE');
  const second = makeAdvisor(advisorTwoId, 'samir.nabil@guc.edu.eg', 'ACTIVE');
  Student.findById = async () => record;
  User.findOne = (filter) => {
    const advisor = String(filter._id) === advisorTwoId ? second : first;
    return { select: async () => advisor, then: (resolve, reject) => Promise.resolve(advisor).then(resolve, reject) };
  };
  ActivityEvent.create = async (value) => { events.push(value); return value; };
  await serve(async (base) => {
    for (const target of [advisorOneId, advisorTwoId]) {
      const response = await fetch(`${base}/coordinator/advisors/students/${advisingStudentId}/advisor`, { method: 'PATCH', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ advisorId: target }) });
      assert.equal(response.status, 200);
    }
    assert.equal(record.advisor, second._id); assert.equal(record.persisted, true);
    assert.deepEqual(record.schedule, ['kept']); assert.deepEqual(record.requests, ['kept']); assert.deepEqual(record.preferences, [{ category: 'Preferred Day', value: 'Monday', priority: 1 }]);
    assert.deepEqual(events.map((item) => item.action), ['ADVISOR_ASSIGNED', 'ADVISOR_REASSIGNED']);
    assert.equal(events[1].details.previousAdvisorId, advisorOneId); assert.equal(events[1].details.advisorId, advisorTwoId);
  });
});

test('FR-14 prevents non-coordinator assignment and FR-15 returns only the signed-in student’s advisor', async () => {
  setActorLookup(); const record = makeStudent(); record.advisor = { fullName: 'Dr. Amina Saleh', email: 'amina.saleh@guc.edu.eg' };
  User.findById = (id) => ({ select: () => Promise.resolve({ _id: id, fullName: 'Student', email: 'student@student.guc.edu.eg', role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE' }) });
  Student.findById = () => ({
    select: () => Promise.resolve({ _id: advisingStudentId, fullName: 'Student', email: 'student@student.guc.edu.eg', role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE' }),
    populate() { return this; }, lean: async () => record,
  });
  await serve(async (base) => {
    const forbidden = await fetch(`${base}/coordinator/advisors/students/${advisingStudentId}/advisor`, { method: 'PATCH', headers: { ...headers('ADVISOR', advisorOneId), 'Content-Type': 'application/json' }, body: JSON.stringify({ advisorId: advisorTwoId }) });
    assert.equal(forbidden.status, 403);
    const response = await fetch(`${base}/students/me/advisor`, { headers: headers('ADVISING_STUDENT', advisingStudentId) });
    assert.equal(response.status, 200); assert.deepEqual((await response.json()).data.advisor, { fullName: 'Dr. Amina Saleh', email: 'amina.saleh@guc.edu.eg' });
  });
});

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import AcademicTerm from '../models/AcademicTerm.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
import { RevokedToken } from '../models/RevokedToken.js';
import router from '../routes/graduationPlanRoutes.js';

const COORD = '000000000000000000000001', OWNER = '000000000000000000000002', STUDENT = '000000000000000000000003', PLAN = '000000000000000000000004', OTHER = '000000000000000000000005';
const clone = value => structuredClone(value);
const match = (row, filter) => row && Object.entries(filter).every(([key, value]) => {
  if (key === '$or') return value.some(branch => match(row, branch));
  if (value?.$in) return value.$in.includes(row[key]);
  if (value?.$exists !== undefined) return (row[key] !== undefined) === value.$exists;
  return String(row[key]) === String(value);
});
const query = value => { const q = { select: () => q, sort: () => q, populate: () => q, session: () => q, lean: async () => clone(value), then: (resolve, reject) => Promise.resolve(clone(value)).then(resolve, reject) }; return q; };

test('FR113 HTTP authorization, fresh validation, privacy, accepted locking and reject/correct/resubmit lifecycle', async () => {
  let failStorage = false, missingCurriculum = false;
  const session = { withTransaction: async work => work(), endSession: async () => {} };
  const events = new Map(), notifications = [];
  let stored = { _id: PLAN, student: STUDENT, createdBy: OWNER, status: 'Submitted', submissionVersion: 1, academicYear: '2035-2036', assignments: [{ courseCode: 'A', term: 'Winter' }], submittedAt: new Date('2035-10-01'), updatedAt: new Date('2035-10-01'), decisions: [], submissionValidation: { terms: [], internal: 'PRIVATE_EVIDENCE' } };
  const student = { _id: STUDENT, studentId: '61-10001', fullName: 'Student', type: 'Advising', major: 'CS', faculty: 'MET', semester: 8, gpa: 2 };
  const terms = [
    { _id: 'winter', name: 'Winter 2035', termStart: '2035-09-01', termEnd: '2036-01-31' },
    { _id: 'spring', name: 'Spring 2036', termStart: '2036-02-01', termEnd: '2036-06-30' },
    { _id: 'summer', name: 'Summer 2036', termStart: '2036-07-01', termEnd: '2036-08-31' },
  ];
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method((await import('mongoose')).default, 'startSession', async () => session);
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', id => query({ _id: id, role: id === COORD ? 'COORDINATOR' : 'ADVISOR', email: 'staff@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }));
  mock.method(User, 'find', filter => { assert.deepEqual(filter, { role: 'COORDINATOR', accountStatus: 'ACTIVE' }); return query([{ _id: COORD }]); });
  mock.method(Student, 'findById', () => query({ ...student, role: 'ADVISING_STUDENT', email: 'student@student.guc.edu.eg', accountStatus: 'ACTIVE' }));
  mock.method(Student, 'findOne', filter => { assert.deepEqual(filter, { _id: STUDENT, type: 'Advising', active: true, accountStatus: 'ACTIVE' }); return query({ _id: STUDENT }); });
  mock.method(Student, 'exists', async () => ({ _id: STUDENT }));
  mock.method(Course, 'exists', async () => !missingCurriculum);
  mock.method(Course, 'find', () => query([{ code: 'A', name: 'Course A', major: 'CS', creditHours: 4, offeringSeason: 'Winter', prerequisites: [] }]));
  mock.method(CourseRecord, 'find', () => query([])); mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(StudentSchedule, 'find', () => query([]));
  mock.method(ExtraHoursRequest, 'find', () => query([]));
  mock.method(CourseOffering, 'find', () => query([])); mock.method(AcademicTerm, 'find', () => query(terms)); mock.method(AcademicTerm, 'findOne', () => query(null));
  mock.method(ExitExamRequest, 'findOne', () => query(null));
  mock.method(GraduationPlan, 'findById', id => { if (failStorage) throw Error('PRIVATE_DB_ERROR'); return query(id === PLAN ? stored : null); });
  mock.method(GraduationPlan, 'findOne', filter => query(match(stored, filter) ? stored : null));
  mock.method(GraduationPlan, 'find', filter => {
    let rows = match(stored, filter) ? [clone(stored)] : [];
    const q = { sort: () => q, select: projection => { rows = rows.map(row => { for (const field of projection.split(' ')) if (field.startsWith('-')) delete row[field.slice(1)]; return row; }); return q; }, lean: async () => rows };
    return q;
  });
  mock.method(GraduationPlan, 'exists', async filter => match(stored, filter) ? { _id: PLAN } : null);
  mock.method(GraduationPlan, 'findOneAndUpdate', async (filter, update) => {
    if (!match(stored, filter)) return null;
    Object.assign(stored, clone(update.$set));
    if (update.$inc?.submissionVersion) stored.submissionVersion = (stored.submissionVersion || 0) + update.$inc.submissionVersion;
    if (update.$push) stored.decisions.push(clone(update.$push.decisions));
    stored.updatedAt = new Date(+stored.updatedAt + 1); return clone(stored);
  });
  mock.method(ActivityEvent, 'findOne', filter => query(events.get(filter.idempotencyKey) || null));
  mock.method(ActivityEvent, 'create', async (records, options) => {
    assert.equal(options.session, session);
    const record = { ...clone(records[0]), _id: `${String(events.size + 1).padStart(24, '0')}` };
    events.set(record.idempotencyKey, record); return [record];
  });
  mock.method(ActivityEvent, 'updateOne', async (filter, update, options) => { assert.equal(options.session, session); return { matchedCount: 1 }; });
  mock.method(Notification, 'findOneAndUpdate', async (filter, update, options) => {
    assert.equal(options.session, session); notifications.push({ filter, value: update.$setOnInsert }); return { ...update.$setOnInsert, _id: 'notice' };
  });
  mock.method(GraduationPlan, 'findOneAndDelete', filter => query(match(stored, filter) ? stored : null));
  const app = express(); app.use(express.json()); app.use('/plans', router);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (suffix = `/submitted/${PLAN}/decision`, body = { decision: 'Accepted', note: 'Confirmed', submissionVersion: 1 }, id = COORD, method = 'POST', auth = true) => fetch(`http://127.0.0.1:${server.address().port}/plans${suffix}`, {
    method, headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer ' + jwt.sign({ id, role: id === STUDENT ? 'ADVISING_STUDENT' : id === COORD ? 'COORDINATOR' : 'ADVISOR' }, process.env.JWT_SECRET, { expiresIn: '1h' }) } : {}) }, ...(method !== 'GET' ? { body: JSON.stringify(body) } : {}),
  });
  try {
    assert.equal((await send(undefined, undefined, COORD, 'POST', false)).status, 401);
    for (const id of [OWNER, OTHER, STUDENT]) assert.equal((await send(undefined, undefined, id)).status, 403);
    assert.equal((await send('/submitted/bad/decision')).status, 400);
    assert.equal((await send(undefined, { decision: 'Rejected', note: ' ', submissionVersion: 1 })).status, 400);
    missingCurriculum = true;
    const blocked = await send(); assert.equal(blocked.status, 422); assert.equal(stored.status, 'Submitted'); assert.ok((await blocked.json()).error.hint.includes('curriculum'));
    missingCurriculum = false;
    const acceptance = { decision: 'Accepted', submissionVersion: 1 };
    const accepted = await send(undefined, acceptance); assert.equal(accepted.status, 200); assert.equal(stored.status, 'Accepted'); assert.ok(!(await accepted.text()).includes('PRIVATE_EVIDENCE'));
    assert.equal((await send(undefined, acceptance)).status, 200); assert.equal(stored.decisions.length, 1); assert.equal(notifications.length, 1);
    const detail = await send(`/submitted/${PLAN}`, undefined, COORD, 'GET');
    assert.equal(detail.status, 200); const publicPlan = (await detail.json()).data.plan;
    assert.equal(publicPlan.status, 'Accepted'); assert.equal(publicPlan.decision.note, ''); assert.ok(!JSON.stringify(publicPlan).includes('PRIVATE_EVIDENCE'));
    for (const method of ['PATCH', 'DELETE']) assert.equal((await send(`/${STUDENT}/drafts/${PLAN}`, { academicYear: stored.academicYear, assignments: [] }, OWNER, method)).status, 404);
    assert.equal((await send(`/${STUDENT}/plans/${PLAN}/submit`, {}, OWNER)).status, 409);
    stored = { ...stored, status: 'Submitted', submissionVersion: 2, decisions: [], submissionValidation: { internal: 'PRIVATE_EVIDENCE' } };
    const rejection = { decision: 'Rejected', note: 'Correct the placement', submissionVersion: 2 };
    assert.equal((await send(undefined, rejection)).status, 200); assert.equal(stored.status, 'Draft');
    assert.equal(notifications.length, 2); assert.equal(notifications[1].value.message, 'Your graduation plan was returned to your Advisor for correction.');
    assert.ok(!notifications[1].value.message.includes(rejection.note));
    const ownerList = await send(`/${STUDENT}/plans`, undefined, OWNER, 'GET');
    assert.equal(ownerList.status, 200);
    const listed = (await ownerList.json()).data.plans;
    assert.equal(listed[0].status, 'Draft'); assert.equal(listed[0].decision.decision, 'Rejected');
    assert.equal(listed[0].decision.note, rejection.note);
    assert.equal(listed[0].decisions, undefined); assert.ok(!JSON.stringify(listed).includes('PRIVATE_EVIDENCE'));
    const otherList = await send(`/${STUDENT}/plans`, undefined, OTHER, 'GET');
    assert.deepEqual((await otherList.json()).data.plans, []);
    assert.equal((await send(`/submitted/${PLAN}`, undefined, COORD, 'GET')).status, 404);
    assert.equal((await send(`/${STUDENT}/plans/${PLAN}`, undefined, COORD, 'GET')).status, 403);
    const owned = await send(`/${STUDENT}/plans/${PLAN}`, undefined, OWNER, 'GET');
    assert.equal(owned.status, 200); const ownerData = (await owned.json()).data.draft;
    assert.equal(ownerData.decisions[0].note, rejection.note); assert.equal(ownerData.decisions[0].submission, undefined);
    assert.equal((await send(`/${STUDENT}/plans/${PLAN}`, undefined, OTHER, 'GET')).status, 404);
    assert.equal((await send(`/${STUDENT}/drafts/${PLAN}`, { academicYear: stored.academicYear, assignments: [{ courseCode: 'A', term: 'Winter' }] }, OWNER, 'PATCH')).status, 200);
    assert.equal((await send(`/${STUDENT}/plans/${PLAN}/submit`, {}, OWNER)).status, 200); assert.equal(stored.submissionVersion, 3);
    assert.equal((await send(undefined, { decision: 'Accepted', note: 'Stale', submissionVersion: 2 })).status, 409);
    assert.equal(stored.status, 'Submitted');
    assert.equal((await send(undefined, { decision: 'Accepted', note: 'Corrected plan confirmed', submissionVersion: 3 })).status, 200); assert.equal(stored.decisions.length, 2);
    assert.equal(notifications.length, 4);
    assert.deepEqual(notifications.map(({ value }) => value.recipientModel), ['Student', 'Student', 'User', 'Student']);
    assert.deepEqual(notifications.map(({ value }) => value.sourceEventId), ['000000000000000000000001', '000000000000000000000002', '000000000000000000000003', '000000000000000000000004']);
    failStorage = true;
    const failed = await send(); assert.equal(failed.status, 500); assert.ok(!(await failed.text()).includes('PRIVATE_DB_ERROR'));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});

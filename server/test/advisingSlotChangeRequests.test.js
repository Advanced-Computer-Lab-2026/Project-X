import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import router from '../routes/advisingStudentRoutes.js';
import AcademicTerm from '../models/AcademicTerm.js';
import AdvisingSlotChangeRequest from '../models/AdvisingSlotChangeRequest.js';
import CourseOffering from '../models/CourseOffering.js';
import { RevokedToken } from '../models/RevokedToken.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';

const id = (n) => n.toString(16).padStart(24, '0');
const STUDENT = id(1), ADVISOR = id(2), COORDINATOR = id(3), TERM = id(4), SCHEDULE = id(5), OFFERING = id(6), SLOT = id(7), REQUEST = id(8);
const query = (value) => {
  const q = {
    select: () => q, populate: () => q, sort: () => q, limit: () => q, lean: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};
const slot = { slotId: SLOT, type: 'Lecture', meetingNumber: 1, group: '2', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.210' };
const student = { _id: STUDENT, role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE', authVersion: 0, type: 'Advising', studentId: '64-12345', fullName: 'Test Student', email: 'student@student.guc.edu.eg', advisor: ADVISOR };
const term = { _id: TERM, name: 'Winter 2026', advisingDeadline: new Date(Date.now() + 86400000) };
const schedule = (overrides = {}) => ({ _id: SCHEDULE, student: STUDENT, academicTerm: TERM, status: 'Ready for Student Review', complete: true, validationIssues: [], courses: [{ offeringId: OFFERING, courseCode: 'CSEN701', courseName: 'Embedded Systems', slots: [slot] }], ...overrides });

afterEach(() => { mock.restoreAll(); });

async function withApi(role, path, { method = 'GET', body, setup = () => {} } = {}) {
  const oldSecret = process.env.JWT_SECRET, oldExpiry = process.env.JWT_EXPIRES_IN;
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.JWT_EXPIRES_IN = '7d';
  mock.method(RevokedToken, 'exists', async () => null);
  if (role === 'ADVISING_STUDENT' || role === 'NORMAL_STUDENT') mock.method(Student, 'findById', () => query({ ...student, role, type: role === 'ADVISING_STUDENT' ? 'Advising' : 'Normal' }));
  else mock.method(User, 'findById', () => query({ _id: role === 'ADVISOR' ? ADVISOR : COORDINATOR, fullName: 'Test Staff', email: role === 'ADVISOR' ? 'advisor@guc.edu.eg' : 'coordinator@guc.edu.eg', role, accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE', authVersion: 0 }));
  setup();
  const app = express(); app.use(express.json()); app.use('/api/advising-students', router);
  const server = await new Promise((resolve) => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const token = jwt.sign({ id: role === 'ADVISING_STUDENT' ? STUDENT : role === 'ADVISOR' ? ADVISOR : COORDINATOR, role, authVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-students${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (oldSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = oldSecret;
    if (oldExpiry === undefined) delete process.env.JWT_EXPIRES_IN; else process.env.JWT_EXPIRES_IN = oldExpiry;
  }
}

function scopeReads({ scheduleDoc = schedule(), termDoc = term } = {}) {
  mock.method(AcademicTerm, 'findById', () => query(termDoc));
  mock.method(StudentSchedule, 'findOne', () => query(scheduleDoc));
}

test('FR40 submits a request for the exact assigned course component and slot without changing the schedule', async () => {
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  let saved;
  mock.method(AdvisingSlotChangeRequest, 'create', async (doc) => { saved = doc; return { ...doc, _id: REQUEST, status: 'Pending', createdAt: new Date(), updatedAt: new Date() }; });
  const result = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
    method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT, preferenceNote: 'Prefer group 3 on Monday.' },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.request.status, 'Pending');
  assert.equal(saved.currentSlotId, SLOT);
  assert.equal(saved.preferenceNote, 'Prefer group 3 on Monday.');
  assert.equal(StudentSchedule.findOne.mock.calls.length, 1);
});

test('FR40 rejects draft, processed, incomplete and deadline-expired schedules', async () => {
  const cases = [
    [schedule({ status: 'Draft', complete: false }), term],
    [schedule({ status: 'Processed' }), term],
    [schedule({ validationIssues: ['Missing lab'] }), term],
    [schedule(), { ...term, advisingDeadline: new Date(Date.now() - 1000) }],
  ];
  for (const [scheduleDoc, termDoc] of cases) {
    mock.restoreAll();
    scopeReads({ scheduleDoc, termDoc });
    const create = mock.method(AdvisingSlotChangeRequest, 'create', async () => { throw new Error('should not write'); });
    const result = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
      method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
      setup: () => mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] })),
    });
    assert.equal(result.status, 409);
    assert.equal(create.mock.calls.length, 0);
  }
});

test('FR40 rejects a slot that is stale or does not match the selected component', async () => {
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  mock.method(AdvisingSlotChangeRequest, 'create', async () => { throw new Error('should not write'); });
  const stale = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', { method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: id(99) } });
  assert.equal(stale.status, 409);
  mock.restoreAll(); scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  const mismatch = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', { method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lab', currentSlotId: SLOT } });
  assert.equal(mismatch.status, 400);
});

test('FR41 lists only the signed-in student’s requests and eligibility for the selected term', async () => {
  scopeReads();
  let filter;
  const saved = [{ _id: REQUEST, academicTerm: { _id: TERM, name: 'Winter 2026' }, status: 'Approved', courseCode: 'CSEN701', courseName: 'Embedded Systems', componentType: 'Lecture', currentSlot: slot, replacementSlot: { ...slot, slotId: id(9), day: 'Monday' }, responseNote: 'Moved to group 3.', createdAt: new Date() }];
  mock.method(AdvisingSlotChangeRequest, 'find', (value) => { filter = value; return query(saved); });
  const result = await withApi('ADVISING_STUDENT', `/me/slot-change-requests?termId=${TERM}`);
  assert.equal(result.status, 200);
  assert.deepEqual(filter, { student: STUDENT, academicTerm: TERM });
  assert.equal(result.body.data.eligibility.canRequest, true);
  assert.equal(result.body.data.requests[0].replacementSlot.day, 'Monday');
  assert.equal(result.body.data.requests[0].responseNote, 'Moved to group 3.');
});

test('FR42 withdraws only the owner’s Pending request and rejects resolved requests', async () => {
  let update;
  mock.method(AdvisingSlotChangeRequest, 'findOne', () => query({ _id: REQUEST, student: STUDENT, status: 'Pending' }));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', (filter, changes) => { update = { filter, changes }; return query({ _id: REQUEST, academicTerm: TERM, status: 'Withdrawn', currentSlot: slot }); });
  const result = await withApi('ADVISING_STUDENT', `/me/slot-change-requests/${REQUEST}/withdraw`, { method: 'POST', body: {} });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.request.status, 'Withdrawn');
  assert.equal(update.filter.status, 'Pending');

  mock.restoreAll();
  mock.method(AdvisingSlotChangeRequest, 'findOne', () => query({ _id: REQUEST, student: STUDENT, status: 'Approved' }));
  const rejected = await withApi('ADVISING_STUDENT', `/me/slot-change-requests/${REQUEST}/withdraw`, { method: 'POST', body: {} });
  assert.equal(rejected.status, 409);
});

test('FR43 scopes Advisors to assigned students and gives Coordinators the full list', async () => {
  let studentFilter, requestFilter;
  mock.method(Student, 'find', (filter) => { studentFilter = filter; return query([{ _id: STUDENT }]); });
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => { requestFilter = filter; return query([]); });
  const advisor = await withApi('ADVISOR', '/slot-change-requests');
  assert.equal(advisor.status, 200);
  assert.deepEqual(studentFilter, { type: 'Advising', advisor: ADVISOR });
  assert.equal(String(requestFilter.student.$in[0]), STUDENT);

  mock.restoreAll();
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => { requestFilter = filter; return query([]); });
  const coordinator = await withApi('COORDINATOR', '/slot-change-requests');
  assert.equal(coordinator.status, 200);
  assert.deepEqual(requestFilter, {});
});

test('FR44 searches visible requests by student ID, student name and course code', async () => {
  for (const search of ['64-12345', 'Mira Salim', 'CSEN 403']) {
    mock.restoreAll();
    let studentLookup, requestFilter;
    mock.method(Student, 'find', (filter) => { studentLookup = filter; return query([{ _id: STUDENT }]); });
    mock.method(AdvisingSlotChangeRequest, 'find', (filter) => { requestFilter = filter; return query([]); });
    const result = await withApi('COORDINATOR', `/slot-change-requests?q=${encodeURIComponent(search)}`);
    assert.equal(result.status, 200);
    assert.equal(String(studentLookup.$or[0].studentId), `/${search}/i`);
    assert.deepEqual(requestFilter.$and[0].$or[0], { courseCode: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') });
    assert.deepEqual(requestFilter.$and[0].$or[1], { student: { $in: [STUDENT] } });
  }
});

test('FR45 filters visible requests by status, Advisor, course and inclusive submission dates', async () => {
  let studentFilter, requestFilter;
  mock.method(Student, 'find', (filter) => { studentFilter = filter; return query([{ _id: STUDENT }]); });
  mock.method(AdvisingSlotChangeRequest, 'find', (filter) => { requestFilter = filter; return query([]); });
  const result = await withApi('COORDINATOR', `/slot-change-requests?status=Pending&advisorId=${ADVISOR}&courseCode=CSEN%20403&submittedFrom=2026-11-01&submittedTo=2026-11-07`);
  assert.equal(result.status, 200);
  assert.deepEqual(studentFilter, { type: 'Advising', advisor: ADVISOR });
  assert.equal(String(requestFilter.student.$in[0]), STUDENT);
  assert.equal(requestFilter.status, 'Pending');
  assert.deepEqual(requestFilter.courseCode, /CSEN 403/i);
  assert.equal(requestFilter.createdAt.$gte.toISOString(), '2026-11-01T00:00:00.000Z');
  assert.equal(requestFilter.createdAt.$lt.toISOString(), '2026-11-08T00:00:00.000Z');
});

test('FR45 rejects invalid status and malformed submission dates', async () => {
  const status = await withApi('COORDINATOR', '/slot-change-requests?status=Unknown');
  assert.equal(status.status, 400);
  const date = await withApi('COORDINATOR', '/slot-change-requests?submittedFrom=2026-02-30');
  assert.equal(date.status, 400);
});

test('FR40 and FR43 routes reject the wrong role', async () => {
  const normal = await withApi('NORMAL_STUDENT', '/me/slot-change-requests?termId=' + TERM);
  assert.equal(normal.status, 403);
  const admin = await withApi('ADMINISTRATOR', '/slot-change-requests');
  assert.equal(admin.status, 403);
});

test('slot request schema records a snapshot and status vocabulary without writing schedules', () => {
  const schema = mongoose.model('AdvisingSlotChangeRequest').schema;
  assert.deepEqual(schema.path('status').enumValues, ['Pending', 'Approved', 'Rejected', 'Withdrawn']);
  assert.ok(schema.indexes().some(([keys, options]) => keys.schedule && keys.currentSlotId && options.unique && options.partialFilterExpression.status === 'Pending'));
  assert.ok(schema.path('replacementSlot'));
});

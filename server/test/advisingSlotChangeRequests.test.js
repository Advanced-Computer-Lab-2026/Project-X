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
import { ActivityEvent } from '../src/models/ActivityEvent.js';
import { Notification } from '../models/Notification.js';
import { RevokedToken } from '../models/RevokedToken.js';
import Student from '../models/Student.js';
import StudentSchedule from '../models/StudentSchedule.js';
import User from '../models/User.js';

const id = (n) => n.toString(16).padStart(24, '0');
let activityEventCounter = 100;
const STUDENT = id(1), ADVISOR = id(2), COORDINATOR = id(3), TERM = id(4), SCHEDULE = id(5), OFFERING = id(6), SLOT = id(7), REQUEST = id(8);
const query = (value) => {
  const q = {
    select: () => q, populate: () => q, sort: () => q, limit: () => q, lean: () => q, session: () => q,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  return q;
};
const slot = { slotId: SLOT, type: 'Lecture', meetingNumber: 1, group: '2', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.210' };
const student = { _id: STUDENT, role: 'ADVISING_STUDENT', accountStatus: 'ACTIVE', authVersion: 0, type: 'Advising', studentId: '64-12345', fullName: 'Test Student', email: 'student@student.guc.edu.eg', advisor: ADVISOR };
const term = { _id: TERM, name: 'Winter 2026', advisingDeadline: new Date(Date.now() + 86400000) };
const schedule = (overrides = {}) => ({ _id: SCHEDULE, student: STUDENT, academicTerm: TERM, status: 'Ready for Student Review', complete: true, validationIssues: [], courses: [{ offeringId: OFFERING, courseCode: 'CSEN701', courseName: 'Embedded Systems', slots: [slot] }], ...overrides });

afterEach(() => { mock.restoreAll(); });

async function withApi(role, path, { method = 'GET', body, setup = () => {}, parallel = 1 } = {}) {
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
    const send = async () => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/advising-students${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: response.status, body: await response.json() };
    };
    const results = await Promise.all(Array.from({ length: parallel }, send));
    return parallel === 1 ? results[0] : results;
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

function mockSlotChangeNotificationWrites({ currentAdvisor = ADVISOR, activeAdvisor = true, failRequest = false, failEvent = false, failNotification = false, failFence = false, failTransaction = false, failUnknownCommit = false, sharedState } = {}) {
  const state = sharedState || { requests: [], events: [], notices: [], requestStatus: 'Pending', advisorFilter: null, revision: 0 };
  const createSession = () => {
    const session = {
    withTransaction: async (work) => {
      const lengths = { requests: state.requests.length, events: state.events.length, notices: state.notices.length };
      const status = state.requestStatus, revision = state.revision;
      try {
        if (failTransaction) throw Object.assign(new Error('transactions are not supported by this deployment'), { code: 20 });
        const result = await work(session);
        if (failUnknownCommit) throw Object.assign(new Error('commit result is unknown'), { hasErrorLabel: (label) => label === 'UnknownTransactionCommitResult' });
        return result;
      }
      catch (error) {
        state.requests.length = lengths.requests;
        state.events.length = lengths.events;
        state.notices.length = lengths.notices;
        state.requestStatus = status;
        state.revision = revision;
        throw error;
      }
    },
    endSession: async () => {},
    };
    return session;
  };
  mock.method(mongoose, 'startSession', async () => createSession());
  mock.method(AdvisingSlotChangeRequest, 'create', async (documents, options) => {
    assert.ok(options.session);
    if (failRequest) throw new Error('request persistence failed');
    if (state.requests.some((item) => item.status === 'Pending')) {
      throw Object.assign(new Error('duplicate pending slot-change request'), { code: 11000 });
    }
    const [document] = documents;
    const created = { ...document, _id: REQUEST, status: 'Pending', createdAt: new Date(), updatedAt: new Date() };
    state.requests.push(created);
    return [created];
  });
  mock.method(ActivityEvent, 'create', async (documents, options) => {
    assert.ok(options.session);
    if (failEvent) throw new Error('activity event persistence failed');
    const created = documents.map((document) => ({ ...document, _id: id(activityEventCounter++) }));
    state.events.push(...created);
    return created;
  });
  mock.method(ActivityEvent, 'findOne', (filter) => query(state.events.find((event) => event.idempotencyKey === filter.idempotencyKey) || null));
  mock.method(ActivityEvent, 'updateOne', async (filter, update, options) => {
    assert.ok(options.session);
    const event = state.events.find((item) => String(item._id) === String(filter._id));
    if (event) event.notificationStatus = update.$set.notificationStatus;
    return { matchedCount: event ? 1 : 0 };
  });
  mock.method(Student, 'findOne', (filter) => {
    if (filter.active) {
      assert.deepEqual(filter, { _id: STUDENT, type: 'Advising', active: true, accountStatus: 'ACTIVE' });
      return query({ _id: STUDENT, type: 'Advising', active: true, accountStatus: 'ACTIVE' });
    }
    assert.deepEqual(filter, { _id: STUDENT, type: 'Advising' });
    return query({ _id: STUDENT, advisor: currentAdvisor });
  });
  mock.method(User, 'findOne', (filter) => {
    state.advisorFilter = filter;
    return query(activeAdvisor && currentAdvisor ? { _id: currentAdvisor } : null);
  });
  mock.method(Student, 'updateOne', async (filter, update, options) => {
    assert.deepEqual(filter, { _id: STUDENT });
    assert.ok(options.session, 'request and workflow revision must share the transaction');
    assert.equal(update.$inc.workflowRevision, 1);
    if (failFence) throw new Error('workflow revision fence failed');
    state.revision += 1;
    return { acknowledged: true, matchedCount: 1 };
  });
  mock.method(Notification, 'findOneAndUpdate', async (filter, update, options) => {
    assert.ok(options.session);
    if (failNotification) throw new Error('notification persistence failed');
    const notice = { _id: id(200 + state.notices.length), ...update.$setOnInsert };
    state.notices.push({ filter, notice });
    return notice;
  });
  return state;
}

test('FR40 submits a request for the exact assigned course component and slot without changing the schedule', async () => {
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  const state = mockSlotChangeNotificationWrites();
  const result = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
    method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT, preferenceNote: 'Prefer group 3 on Monday.' },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.request.status, 'Pending');
  assert.equal(state.requests[0].currentSlotId, SLOT);
  assert.equal(state.requests[0].preferenceNote, 'Prefer group 3 on Monday.');
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].action, 'SLOT_CHANGE_REQUEST_SUBMITTED');
  assert.equal(state.events[0].notificationStatus, 'SENT');
  assert.equal(state.revision, 1);
  assert.equal(state.notices.length, 1);
  assert.equal(state.notices[0].filter.recipientId, ADVISOR);
  assert.equal(state.notices[0].filter.recipientModel, 'User');
  assert.equal(state.notices[0].notice.type, 'ADVISING_SLOT_CHANGE_SUBMITTED');
  assert.equal(state.notices[0].notice.relatedEntityId, STUDENT);
  assert.equal(state.notices[0].notice.sourceEventId, state.events[0]._id);
  assert.doesNotMatch(state.notices[0].notice.message, /prefer group/i);
  assert.deepEqual(state.advisorFilter, { _id: ADVISOR, role: 'ADVISOR', accountStatus: 'ACTIVE', $or: [{ advisingStatus: 'ACTIVE' }, { advisingStatus: { $exists: false } }] });
  assert.equal(StudentSchedule.findOne.mock.calls.length, 2, 'eligibility is rechecked inside the transaction');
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

test('FR40 treats date-only deadline as inclusive through the end of the deadline date', async () => {
  // Midnight UTC of today's date (date-only value like '2026-11-15' stored in MongoDB)
  const todayDateOnly = new Date(new Date().toISOString().slice(0, 10));
  scopeReads({ termDoc: { ...term, advisingDeadline: todayDateOnly } });
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  mockSlotChangeNotificationWrites();
  const result = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
    method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
  });
  assert.equal(result.status, 201);
  assert.equal(result.body.data.request.status, 'Pending');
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
  const state = mockSlotChangeNotificationWrites();
  mock.method(AdvisingSlotChangeRequest, 'findOne', () => query({ _id: REQUEST, student: STUDENT, status: 'Pending' }));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', (filter, changes, options) => {
    update = { filter, changes, options };
    assert.equal(state.requestStatus, 'Pending');
    state.requestStatus = 'Withdrawn';
    return query({ _id: REQUEST, student: STUDENT, academicTerm: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT, status: 'Withdrawn', currentSlot: slot });
  });
  const result = await withApi('ADVISING_STUDENT', `/me/slot-change-requests/${REQUEST}/withdraw`, { method: 'POST', body: {} });
  assert.equal(result.status, 200);
  assert.equal(result.body.data.request.status, 'Withdrawn');
  assert.equal(update.filter.status, 'Pending');
  assert.ok(update.options.session);
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].action, 'SLOT_CHANGE_REQUEST_WITHDRAWN');
  assert.equal(state.revision, 1);
  assert.equal(state.notices.length, 1);
  assert.equal(state.notices[0].filter.recipientId, ADVISOR);
  assert.equal(state.notices[0].notice.type, 'ADVISING_SLOT_CHANGE_WITHDRAWN');
  assert.equal(state.notices[0].notice.sourceEventId, state.events[0]._id);

  mock.restoreAll();
  mock.method(AdvisingSlotChangeRequest, 'findOne', () => query({ _id: REQUEST, student: STUDENT, status: 'Approved' }));
  const rejected = await withApi('ADVISING_STUDENT', `/me/slot-change-requests/${REQUEST}/withdraw`, { method: 'POST', body: {} });
  assert.equal(rejected.status, 409);
});

test('FR119B skips notices for missing, inactive, or dangling assigned advisors but preserves the request action', async () => {
  for (const advisorState of [
    { currentAdvisor: null, activeAdvisor: false },
    { currentAdvisor: ADVISOR, activeAdvisor: false },
  ]) {
    mock.restoreAll();
    scopeReads();
    mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
    const state = mockSlotChangeNotificationWrites(advisorState);
    const result = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
      method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
    });
    assert.equal(result.status, 201);
    assert.equal(state.requests.length, 1);
    assert.equal(state.events.length, 1);
    assert.equal(state.notices.length, 0);
  }
});

test('FR119B uses the currently assigned advisor at withdrawal, not the advisor at submission', async () => {
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  const submitted = mockSlotChangeNotificationWrites({ currentAdvisor: ADVISOR });
  const submitResult = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
    method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
  });
  assert.equal(submitResult.status, 201);
  assert.equal(submitted.notices[0].filter.recipientId, ADVISOR);
  const submissionEventId = submitted.events[0]._id;

  mock.restoreAll();
  const reassignedAdvisor = id(9);
  const withdrawn = mockSlotChangeNotificationWrites({ currentAdvisor: reassignedAdvisor });
  mock.method(AdvisingSlotChangeRequest, 'findOne', () => query({ _id: REQUEST, student: STUDENT, status: 'Pending' }));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', (filter, changes, options) => {
    assert.equal(filter.status, 'Pending');
    assert.ok(options.session);
    return query({ _id: REQUEST, student: STUDENT, academicTerm: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT, status: changes.$set.status, currentSlot: slot });
  });
  const withdrawResult = await withApi('ADVISING_STUDENT', `/me/slot-change-requests/${REQUEST}/withdraw`, { method: 'POST', body: {} });
  assert.equal(withdrawResult.status, 200);
  assert.equal(withdrawn.notices[0].filter.recipientId, reassignedAdvisor);
  assert.notEqual(withdrawn.events[0]._id, submissionEventId);
});

test('FR119B rolls back submission when transactions, request, revision, event, or notification persistence fail', async () => {
  for (const failure of [{ failTransaction: true }, { failUnknownCommit: true }, { failRequest: true }, { failFence: true }, { failEvent: true }, { failNotification: true }]) {
    mock.restoreAll();
    scopeReads();
    mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
    const state = mockSlotChangeNotificationWrites(failure);
    const result = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
      method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
    });
    assert.equal(result.status, failure.failTransaction || failure.failUnknownCommit ? 503 : 500);
    assert.equal(state.requests.length, 0);
    assert.equal(state.events.length, 0);
    assert.equal(state.notices.length, 0);
    assert.equal(state.revision, 0);
  }
});

test('FR119B concurrent duplicate submissions produce one request event and notification', async () => {
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  const state = mockSlotChangeNotificationWrites();
  const results = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
    method: 'POST', parallel: 2,
    body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
  });
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
  assert.equal(state.requests.length, 1);
  assert.equal(state.events.length, 1);
  assert.equal(state.notices.length, 1);
  assert.equal(state.revision, 1);
});

test('FR119B repeated submission retry does not duplicate its event or notification', async () => {
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  const state = mockSlotChangeNotificationWrites();
  const body = { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT };
  const first = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', { method: 'POST', body });
  assert.equal(first.status, 201);

  mock.restoreAll();
  scopeReads();
  mock.method(CourseOffering, 'findOne', () => query({ scheduleSlots: [{ _id: SLOT }] }));
  mockSlotChangeNotificationWrites({ sharedState: state });
  const retry = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', { method: 'POST', body });
  assert.equal(retry.status, 409);
  assert.equal(state.requests.length, 1);
  assert.equal(state.events.length, 1);
  assert.equal(state.notices.length, 1);
});

test('FR119B concurrent withdrawal attempts produce one event and notification', async () => {
  const state = mockSlotChangeNotificationWrites();
  mock.method(AdvisingSlotChangeRequest, 'findOne', () => query({ _id: REQUEST, student: STUDENT, status: 'Pending' }));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', (filter, changes, options) => {
    assert.ok(options.session);
    if (state.requestStatus !== 'Pending') return query(null);
    state.requestStatus = 'Withdrawn';
    return query({ _id: REQUEST, student: STUDENT, academicTerm: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT, status: changes.$set.status, currentSlot: slot });
  });
  const results = await withApi('ADVISING_STUDENT', `/me/slot-change-requests/${REQUEST}/withdraw`, {
    method: 'POST', parallel: 2, body: {},
  });
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(state.events.length, 1);
  assert.equal(state.notices.length, 1);
});

test('FR119B validation and authorization failures do not create events or notices', async () => {
  const state = mockSlotChangeNotificationWrites();
  const invalid = await withApi('ADVISING_STUDENT', '/me/slot-change-requests', {
    method: 'POST', body: {},
  });
  assert.equal(invalid.status, 400);
  assert.equal(state.events.length, 0);
  assert.equal(state.notices.length, 0);

  mock.restoreAll();
  const authState = mockSlotChangeNotificationWrites();
  const unauthorized = await withApi('NORMAL_STUDENT', '/me/slot-change-requests', {
    method: 'POST', body: { termId: TERM, courseCode: 'CSEN701', componentType: 'Lecture', currentSlotId: SLOT },
  });
  assert.equal(unauthorized.status, 403);
  assert.equal(authState.events.length, 0);
  assert.equal(authState.notices.length, 0);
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

test('FR46 Advisor can view details of an assigned student slot-change request', async () => {
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, studentId: '64-12345', fullName: 'Test Student', email: 'student@student.guc.edu.eg', advisor: { _id: ADVISOR, fullName: 'Test Advisor', email: 'advisor@guc.edu.eg' } },
    academicTerm: { _id: TERM, name: 'Winter 2026', advisingDeadline: term.advisingDeadline },
    courseCode: 'CSEN701',
    courseName: 'Embedded Systems',
    componentType: 'Lecture',
    currentSlot: slot,
    preferenceNote: 'Prefer group 3 on Monday.',
    status: 'Pending',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  mock.method(AdvisingSlotChangeRequest, 'findById', (id) => query(mockDoc));
  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data.request.id, REQUEST);
  assert.equal(result.body.data.request.student.studentId, '64-12345');
  assert.equal(result.body.data.request.preferenceNote, 'Prefer group 3 on Monday.');
  assert.equal(result.body.data.request.term.name, 'Winter 2026');
});

test('FR46 Advisor is forbidden from viewing a request belonging to another advisor’s student', async () => {
  const otherAdvisorId = id(99);
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, studentId: '64-12345', fullName: 'Test Student', email: 'student@student.guc.edu.eg', advisor: { _id: otherAdvisorId, fullName: 'Other Advisor', email: 'other@guc.edu.eg' } },
    academicTerm: { _id: TERM, name: 'Winter 2026' },
    courseCode: 'CSEN701',
    courseName: 'Embedded Systems',
    componentType: 'Lecture',
    currentSlot: slot,
    status: 'Pending',
  };
  mock.method(AdvisingSlotChangeRequest, 'findById', (id) => query(mockDoc));
  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}`);
  assert.equal(result.status, 403);
  assert.equal(result.body.success, false);
  assert.match(result.body.error.message, /not authorized/i);
});

test('FR46 Coordinator can view details of any advising student request', async () => {
  const otherAdvisorId = id(99);
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, studentId: '64-12345', fullName: 'Test Student', email: 'student@student.guc.edu.eg', advisor: { _id: otherAdvisorId, fullName: 'Other Advisor', email: 'other@guc.edu.eg' } },
    academicTerm: { _id: TERM, name: 'Winter 2026' },
    courseCode: 'CSEN701',
    courseName: 'Embedded Systems',
    componentType: 'Lecture',
    currentSlot: slot,
    status: 'Pending',
  };
  mock.method(AdvisingSlotChangeRequest, 'findById', (id) => query(mockDoc));
  const result = await withApi('COORDINATOR', `/slot-change-requests/${REQUEST}`);
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data.request.id, REQUEST);
});

test('FR46 rejects malformed request ID and non-existent request', async () => {
  const malformed = await withApi('COORDINATOR', '/slot-change-requests/invalid-hex-id');
  assert.equal(malformed.status, 400);

  mock.method(AdvisingSlotChangeRequest, 'findById', (id) => query(null));
  const notFound = await withApi('COORDINATOR', `/slot-change-requests/${REQUEST}`);
  assert.equal(notFound.status, 404);
});

test('FR46 rejects unauthorized roles', async () => {
  const studentResult = await withApi('ADVISING_STUDENT', `/slot-change-requests/${REQUEST}`);
  assert.equal(studentResult.status, 403);
  const adminResult = await withApi('ADMINISTRATOR', `/slot-change-requests/${REQUEST}`);
  assert.equal(adminResult.status, 403);
});

const makeSlotsArray = (arr) => {
  const res = [...arr];
  res.id = function(targetId) {
    return this.find((s) => String(s._id) === String(targetId));
  };
  return res;
};

test('FR47 compares current slot with available alternatives, calculating remaining seats and clash detection', async () => {
  const ALT_CLEAN = id(20), ALT_FULL = id(21), ALT_CLASH = id(22);
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, studentId: '64-12345', fullName: 'Test Student', email: 'student@student.guc.edu.eg', advisor: { _id: ADVISOR, fullName: 'Test Advisor', email: 'advisor@guc.edu.eg' } },
    academicTerm: { _id: TERM, name: 'Winter 2026' },
    schedule: SCHEDULE,
    offering: OFFERING,
    courseCode: 'CSEN701',
    courseName: 'Embedded Systems',
    componentType: 'Lecture',
    currentSlotId: SLOT,
    currentSlot: slot,
    status: 'Pending',
  };
  const mathSlot = { slotId: id(30), type: 'Lecture', meetingNumber: 1, group: '1', day: 'Tuesday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.101' };
  const mockSchedule = {
    _id: SCHEDULE,
    courses: [
      { courseCode: 'CSEN701', offeringId: OFFERING, slots: [{ ...slot, slotId: SLOT }] },
      { courseCode: 'MATH701', offeringId: id(50), slots: [mathSlot] },
    ],
  };
  const offeringSlots = makeSlotsArray([
    { _id: SLOT, type: 'Lecture', meetingNumber: 1, group: '2', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.210', capacity: 30, enrolledCount: 10 },
    { _id: ALT_CLEAN, type: 'Lecture', meetingNumber: 1, group: '3', day: 'Monday', period: 2, startTime: '10:00', endTime: '11:30', location: 'C7.211', capacity: 30, enrolledCount: 20 },
    { _id: ALT_FULL, type: 'Lecture', meetingNumber: 1, group: '4', day: 'Wednesday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.212', capacity: 25, enrolledCount: 25 },
    { _id: ALT_CLASH, type: 'Lecture', meetingNumber: 1, group: '5', day: 'Tuesday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.213', capacity: 30, enrolledCount: 5 },
  ]);
  const mockOffering = { _id: OFFERING, status: 'Open', scheduleSlots: offeringSlots };

  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockDoc));
  mock.method(StudentSchedule, 'findById', () => query(mockSchedule));
  mock.method(CourseOffering, 'findById', () => query(mockOffering));

  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/alternatives`);
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(result.body.data.currentSlot.remainingSeats, 20);
  assert.equal(result.body.data.alternatives.length, 3);

  const cleanAlt = result.body.data.alternatives.find((a) => a.slotId === ALT_CLEAN);
  assert.equal(cleanAlt.hasSeats, true);
  assert.equal(cleanAlt.remainingSeats, 10);
  assert.equal(cleanAlt.hasClash, false);
  assert.equal(cleanAlt.canSelect, true);

  const fullAlt = result.body.data.alternatives.find((a) => a.slotId === ALT_FULL);
  assert.equal(fullAlt.hasSeats, false);
  assert.equal(fullAlt.remainingSeats, 0);
  assert.equal(fullAlt.canSelect, false);

  const clashAlt = result.body.data.alternatives.find((a) => a.slotId === ALT_CLASH);
  assert.equal(clashAlt.hasSeats, true);
  assert.equal(clashAlt.hasClash, true);
  assert.match(clashAlt.clashReason, /MATH701/);
  assert.equal(clashAlt.canSelect, false);
});

test('FR47 Advisor is rejected with 403 when viewing alternatives for another advisor’s student', async () => {
  const otherAdvisorId = id(99);
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, advisor: { _id: otherAdvisorId } },
    status: 'Pending',
  };
  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockDoc));
  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/alternatives`);
  assert.equal(result.status, 403);
});

test('FR48 rejects an advising-student slot-change request with an optional response note', async () => {
  const notificationState = mockSlotChangeNotificationWrites();
  let savedStatus = '', savedNote = '';
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, studentId: '64-12345', advisor: { _id: ADVISOR } },
    status: 'Pending',
    save: async function() { savedStatus = this.status; savedNote = this.responseNote; return this; },
  };
  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockDoc));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', async (filter, update, options) => {
    assert.equal(filter.status, 'Pending'); assert.ok(options.session);
    savedStatus = update.$set.status; savedNote = update.$set.responseNote;
    Object.assign(mockDoc, update.$set);
    return { ...mockDoc, ...update.$set, student: STUDENT };
  });
  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST',
    body: { action: 'reject', responseNote: 'No matching times available.' },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(savedStatus, 'Rejected');
  assert.equal(savedNote, 'No matching times available.');
  assert.equal(notificationState.events.length, 1);
  assert.equal(notificationState.events[0].action, 'ADVISING_SLOT_CHANGE_REJECTED');
  assert.equal(notificationState.events[0].notificationStatus, 'SENT');
  assert.equal(notificationState.notices.length, 1);
  assert.equal(notificationState.notices[0].notice.recipientModel, 'Student');
  assert.equal(String(notificationState.notices[0].notice.recipientId), STUDENT);
  assert.equal(String(notificationState.notices[0].notice.relatedEntityId), REQUEST);
  assert.equal(String(notificationState.notices[0].notice.sourceEventId), String(notificationState.events[0]._id));
  assert.doesNotMatch(notificationState.notices[0].notice.message, /matching times available/i);
});

test('FR48 approves a slot-change request, updating schedule slot snapshot and offering enrolledCounts', async () => {
  const notificationState = mockSlotChangeNotificationWrites();
  const NEW_SLOT = id(20);
  const assignedSlotObj = {
    ...slot,
    set: function(obj) { Object.assign(this, obj); },
  };
  const mockSchedule = {
    _id: SCHEDULE,
    courses: [{ courseCode: 'CSEN701', offeringId: OFFERING, slots: [assignedSlotObj] }],
    save: async function() { return this; },
  };
  const newSlotDoc = { _id: NEW_SLOT, type: 'Lecture', meetingNumber: 1, group: '3', day: 'Monday', period: 2, startTime: '10:00', endTime: '11:30', location: 'C7.211', capacity: 30, enrolledCount: 15 };
  const oldSlotDoc = { _id: SLOT, type: 'Lecture', meetingNumber: 1, group: '2', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.210', capacity: 30, enrolledCount: 10 };
  const offeringSlots = makeSlotsArray([oldSlotDoc, newSlotDoc]);
  const mockOffering = {
    _id: OFFERING,
    status: 'Open',
    scheduleSlots: offeringSlots,
    save: async function() { return this; },
  };
  let requestApproved = false;
  const mockReqDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, studentId: '64-12345', advisor: { _id: ADVISOR } },
    schedule: SCHEDULE,
    courseCode: 'CSEN701',
    componentType: 'Lecture',
    currentSlotId: SLOT,
    currentSlot: slot,
    status: 'Pending',
    save: async function() { requestApproved = (this.status === 'Approved'); return this; },
  };

  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockReqDoc));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', async (filter, update, options) => {
    assert.equal(filter.status, 'Pending'); assert.ok(options.session);
    requestApproved = update.$set.status === 'Approved';
    Object.assign(mockReqDoc, update.$set);
    return { ...mockReqDoc, ...update.$set, student: STUDENT };
  });
  mock.method(StudentSchedule, 'findById', () => query(mockSchedule));
  mock.method(CourseOffering, 'findById', () => query(mockOffering));

  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST',
    body: { action: 'approve', replacementSlotId: NEW_SLOT, responseNote: 'Approved for group 3.' },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.success, true);
  assert.equal(requestApproved, true);
  assert.equal(notificationState.events.length, 1);
  assert.equal(notificationState.events[0].action, 'ADVISING_SLOT_CHANGE_APPROVED');
  assert.equal(notificationState.notices.length, 1);
  assert.equal(notificationState.notices[0].notice.type, 'ADVISING_SLOT_CHANGE_APPROVED');
  assert.equal(String(notificationState.notices[0].notice.recipientId), STUDENT);
  assert.equal(String(notificationState.notices[0].notice.relatedEntityId), REQUEST);
  assert.equal(String(notificationState.notices[0].notice.sourceEventId), String(notificationState.events[0]._id));
  assert.equal(oldSlotDoc.enrolledCount, 9);
  assert.equal(newSlotDoc.enrolledCount, 16);
  assert.equal(String(assignedSlotObj.slotId), NEW_SLOT);
  assert.equal(assignedSlotObj.group, '3');
});

test('FR48 notification failure rolls back a slot-change decision and its event', async () => {
  const state = mockSlotChangeNotificationWrites({ failNotification: true });
  const mockDoc = { _id: REQUEST, student: { _id: STUDENT, advisor: { _id: ADVISOR } }, status: 'Pending', courseCode: 'CSEN701', componentType: 'Lecture' };
  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockDoc));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', async (_filter, update, options) => {
    assert.ok(options.session);
    state.requestStatus = update.$set.status;
    Object.assign(mockDoc, update.$set);
    return { ...mockDoc, student: STUDENT };
  });
  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST', body: { action: 'reject' },
  });
  assert.equal(result.status, 500);
  assert.equal(state.requestStatus, 'Pending');
  assert.equal(state.events.length, 0);
  assert.equal(state.notices.length, 0);
});

test('FR48 concurrent identical decisions commit one student notification', async () => {
  const state = mockSlotChangeNotificationWrites();
  const mockDoc = { _id: REQUEST, student: { _id: STUDENT, advisor: { _id: ADVISOR } }, status: 'Pending', courseCode: 'CSEN701', componentType: 'Lecture' };
  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockDoc));
  mock.method(AdvisingSlotChangeRequest, 'findOneAndUpdate', async (_filter, update, options) => {
    assert.ok(options.session);
    if (state.requestStatus !== 'Pending') return null;
    state.requestStatus = update.$set.status;
    Object.assign(mockDoc, update.$set);
    return { ...mockDoc, student: STUDENT };
  });
  const results = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST', body: { action: 'reject' }, parallel: 2,
  });
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal(state.events.length, 1);
  assert.equal(state.notices.length, 1);
});

test('FR48 approval rejects full slot or clashing slot with 409', async () => {
  mockSlotChangeNotificationWrites();
  const FULL_SLOT = id(21), CLASH_SLOT = id(22);
  const assignedSlotObj = { ...slot, set: function(obj) { Object.assign(this, obj); } };
  const mathSlot = { slotId: id(30), type: 'Lecture', meetingNumber: 1, group: '1', day: 'Tuesday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.101' };
  const mockSchedule = {
    _id: SCHEDULE,
    courses: [
      { courseCode: 'CSEN701', offeringId: OFFERING, slots: [assignedSlotObj] },
      { courseCode: 'MATH701', offeringId: id(50), slots: [mathSlot] },
    ],
    save: async function() { return this; },
  };
  const fullSlotDoc = { _id: FULL_SLOT, type: 'Lecture', meetingNumber: 1, group: '4', day: 'Wednesday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.212', capacity: 25, enrolledCount: 25 };
  const clashSlotDoc = { _id: CLASH_SLOT, type: 'Lecture', meetingNumber: 1, group: '5', day: 'Tuesday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.213', capacity: 30, enrolledCount: 5 };
  const oldSlotDoc = { _id: SLOT, type: 'Lecture', meetingNumber: 1, group: '2', day: 'Sunday', period: 1, startTime: '08:15', endTime: '09:45', location: 'C7.210', capacity: 30, enrolledCount: 10 };
  const offeringSlots = makeSlotsArray([oldSlotDoc, fullSlotDoc, clashSlotDoc]);
  const mockOffering = { _id: OFFERING, status: 'Open', scheduleSlots: offeringSlots, save: async function() { return this; } };
  const mockReqDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, advisor: { _id: ADVISOR } },
    schedule: SCHEDULE,
    courseCode: 'CSEN701',
    componentType: 'Lecture',
    currentSlotId: SLOT,
    currentSlot: slot,
    status: 'Pending',
    save: async function() { return this; },
  };

  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockReqDoc));
  mock.method(StudentSchedule, 'findById', () => query(mockSchedule));
  mock.method(CourseOffering, 'findById', () => query(mockOffering));

  const fullResult = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST', body: { action: 'approve', replacementSlotId: FULL_SLOT },
  });
  assert.equal(fullResult.status, 409);
  assert.match(fullResult.body.error.message, /no remaining seats/i);

  const clashResult = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST', body: { action: 'approve', replacementSlotId: CLASH_SLOT },
  });
  assert.equal(clashResult.status, 409);
  assert.match(clashResult.body.error.message, /clash/i);
});

test('FR48 rejects decisions on non-pending requests with 409', async () => {
  const mockDoc = {
    _id: REQUEST,
    student: { _id: STUDENT, advisor: { _id: ADVISOR } },
    status: 'Approved',
  };
  mock.method(AdvisingSlotChangeRequest, 'findById', () => query(mockDoc));
  const result = await withApi('ADVISOR', `/slot-change-requests/${REQUEST}/decision`, {
    method: 'POST', body: { action: 'reject' },
  });
  assert.equal(result.status, 409);
});

test('slot request schema records a snapshot and status vocabulary without writing schedules', () => {
  const schema = mongoose.model('AdvisingSlotChangeRequest').schema;
  assert.deepEqual(schema.path('status').enumValues, ['Pending', 'Approved', 'Rejected', 'Withdrawn']);
  assert.ok(schema.indexes().some(([keys, options]) => keys.schedule && keys.currentSlotId && options.unique && options.partialFilterExpression.status === 'Pending'));
  assert.ok(schema.path('replacementSlot'));
});

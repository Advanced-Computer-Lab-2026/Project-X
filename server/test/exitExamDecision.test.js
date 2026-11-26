import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { decideExitExam, reviewExitExam } from '../services/exitExamDecision.js';
import ExitExamRequest from '../models/ExitExamRequest.js';
import GraduationPlan from '../models/GraduationPlan.js';
import Student from '../models/Student.js';
import User from '../models/User.js';
import Course from '../models/Course.js';
import CourseRecord from '../models/CourseRecord.js';
import CourseOffering from '../models/CourseOffering.js';
import StudentSchedule from '../models/StudentSchedule.js';
import ExtraHoursRequest from '../models/ExtraHoursRequest.js';
import AcademicTerm from '../models/AcademicTerm.js';
import { RevokedToken } from '../models/RevokedToken.js';
import reviewRouter from '../routes/exitExamRoutes.js';
import planRouter from '../routes/graduationPlanRoutes.js';

const STUDENT = '000000000000000000000001', ADVISOR = '000000000000000000000002', COORD = '000000000000000000000003', OTHER = '000000000000000000000004', PLAN = '000000000000000000000005', REQUEST = '000000000000000000000006';
const STAMP = new Date('2026-11-13T12:00:00Z');
const query = value => { const q = { select: () => q, populate: () => q, sort: () => q, lean: async () => value, then: (r, j) => Promise.resolve(value).then(r, j) }; return q; };
const draft = () => ({ _id: PLAN, student: STUDENT, createdBy: ADVISOR, status: 'Draft', academicYear: '2035-2036', assignments: [{ courseCode: 'B', term: 'Summer' }], updatedAt: STAMP, __v: 0 });
const request = () => ({ _id: REQUEST, student: STUDENT, requestedBy: ADVISOR, graduationPlan: PLAN, courseCode: 'A', courseName: 'A course', academicYear: '2035-2036', reason: 'Required prerequisite is offered too late.', status: 'Pending', updatedAt: STAMP });
const eligible = async () => ({ eligible: true, status: 'ELIGIBLE', course: { courseCode: 'A' } });
const decision = overrides => ({ requestId: REQUEST, coordinatorId: COORD, decision: 'Approved', responseNote: 'Approved after reviewing repeat options.', ...overrides });

function fixture() {
  const state = { plan: draft(), request: request(), locked: null, saved: null, transactions: 0, rollbacks: 0 };
  const session = { name: 'same-session' };
  const requests = {
    findById: () => query(structuredClone(state.request)),
    findOneAndUpdate: async (filter, update, options) => {
      state.saved = { filter, update, options };
      if (state.request?.status !== filter.status || String(state.request.updatedAt) !== String(filter.updatedAt)) return null;
      Object.assign(state.request, update.$set); return structuredClone(state.request);
    },
  };
  const plans = {
    findOne: () => query(structuredClone(state.plan)),
    updateOne: async (filter, update, options) => {
      state.locked = { filter, update, options };
      if (!state.plan || Object.entries(filter).some(([key, value]) => String(state.plan[key]) !== String(value))) return { matchedCount: 0 };
      state.plan.__v++; return { matchedCount: 1 };
    },
  };
  const transact = async work => {
    state.transactions++;
    const original = structuredClone({ plan: state.plan, request: state.request });
    try { return await work(session); }
    catch (error) { state.rollbacks++; state.plan = original.plan; state.request = original.request; throw error; }
  };
  return { state, session, options: { requests, plans, transact, evaluate: eligible } };
}

test('FR109 validates decisions/notes and handles a missing request', async () => {
  const f = fixture();
  for (const invalid of [{ decision: 'Pending' }, { responseNote: '' }, { responseNote: '  ' }, { responseNote: 'x'.repeat(2001) }]) {
    assert.equal((await decideExitExam(decision(invalid), f.options)).status, 400);
  }
  f.state.request = null;
  assert.equal((await decideExitExam(decision(), f.options)).status, 404);
});
test('approval locks the checked draft and writes the decision in the same transaction', async () => {
  const f = fixture(); const before = structuredClone(f.state.plan);
  const result = await decideExitExam(decision(), f.options);
  assert.equal(result.request.status, 'Approved'); assert.equal(f.state.transactions, 1);
  assert.equal(f.state.locked.options.session, f.session); assert.equal(f.state.saved.options.session, f.session);
  assert.equal(f.state.locked.options.timestamps, false);
  assert.equal(f.state.locked.filter.updatedAt.getTime(), STAMP.getTime());
  assert.equal(f.state.saved.update.$set.decidedBy, COORD);
  assert.ok(f.state.saved.update.$set.decidedAt instanceof Date);
  assert.equal(f.state.saved.update.$set.decisionValidation.status, 'ELIGIBLE');
  assert.deepEqual(f.state.plan.assignments, before.assignments); assert.equal(f.state.plan.status, 'Draft');
  assert.equal(f.state.plan.updatedAt.getTime(), before.updatedAt.getTime()); assert.equal(f.state.plan.__v, 1);
});
test('ineligible/inconclusive requests cannot be approved and require no writes', async () => {
  for (const status of ['CAN_SCHEDULE', 'NEEDS_DATA', 'APPROVAL_CHECK_REQUIRED', 'SEARCH_LIMIT']) {
    const f = fixture();
    const result = await decideExitExam(decision(), { ...f.options, evaluate: async () => ({ eligible: false, status, message: status }) });
    assert.equal(result.status, 422); assert.equal(result.message, status); assert.equal(f.state.transactions, 0); assert.equal(f.state.saved, null);
  }
});
test('a draft edit during eligibility checking blocks approval without persisting a decision', async () => {
  const f = fixture();
  const result = await decideExitExam(decision(), { ...f.options, evaluate: async () => {
    f.state.plan.updatedAt = new Date('2026-11-13T13:00:00Z'); return eligible();
  } });
  assert.equal(result.status, 409); assert.equal(result.code, 'PLAN_CHANGED'); assert.equal(f.state.rollbacks, 1);
  assert.equal(f.state.request.status, 'Pending'); assert.equal(f.state.plan.__v, 0); assert.equal(f.state.saved, null);
});
test('request conflict aborts the transaction and rolls back the draft revision', async () => {
  const f = fixture();
  f.options.requests.findOneAndUpdate = async () => null;
  const result = await decideExitExam(decision(), f.options);
  assert.equal(result.status, 409); assert.equal(f.state.rollbacks, 1); assert.equal(f.state.plan.__v, 0); assert.equal(f.state.request.status, 'Pending');
});
test('rejection works for a legacy request without touching its private draft', async () => {
  const f = fixture(); delete f.state.request.graduationPlan;
  f.options.evaluate = async () => { throw Error('rejection must not require eligibility'); };
  const result = await decideExitExam(decision({ decision: 'Rejected', responseNote: ' Resubmit with a saved draft. ' }), f.options);
  assert.equal(result.request.status, 'Rejected'); assert.equal(result.request.responseNote, 'Resubmit with a saved draft.');
  assert.equal(result.request.decisionValidation, null); assert.equal(f.state.transactions, 0); assert.equal(f.state.locked, null);
});
test('final decisions are immutable and identical lost-response retries are idempotent', async () => {
  const f = fixture();
  await decideExitExam(decision(), f.options);
  assert.equal((await decideExitExam(decision(), f.options)).request.status, 'Approved'); assert.equal(f.state.transactions, 1);
  for (const changed of [{ coordinatorId: OTHER }, { decision: 'Rejected' }, { responseNote: 'different note' }]) {
    assert.equal((await decideExitExam(decision(changed), f.options)).code, 'REQUEST_ALREADY_DECIDED');
  }
});
test('competing Coordinator decisions cannot overwrite the winner; identical racing retry succeeds', async () => {
  for (const identical of [false, true]) {
    const f = fixture(); const transact = f.options.transact;
    f.options.transact = work => {
      Object.assign(f.state.request, { status: 'Approved', decidedBy: identical ? COORD : OTHER, responseNote: decision().responseNote });
      return transact(work);
    };
    const result = await decideExitExam(decision(), f.options);
    assert.equal(f.state.rollbacks, 1); assert.equal(f.state.plan.__v, 0);
    if (identical) assert.equal(result.request.status, 'Approved');
    else { assert.equal(result.status, 409); assert.equal(f.state.request.decidedBy, OTHER); }
  }
});
test('approval requires transactions and never falls back to unsafe writes', async () => {
  const f = fixture();
  const result = await decideExitExam(decision(), { ...f.options, transact: async () => { throw Object.assign(new Error('Transaction numbers are only allowed on a replica set member'), { code: 20 }); } });
  assert.equal(result.status, 503); assert.equal(result.code, 'TRANSACTIONS_UNAVAILABLE'); assert.equal(f.state.saved, null);
});
test('review blocks missing, changed and submitted linked plans', async () => {
  const f = fixture();
  assert.equal((await reviewExitExam({ ...request(), graduationPlan: null }, f.options)).status, 'LEGACY_REQUEST');
  f.state.plan.academicYear = '2040-2041'; assert.equal((await reviewExitExam(request(), f.options)).status, 'PLAN_CHANGED');
  f.state.plan = { ...draft(), status: 'Submitted' }; assert.equal((await reviewExitExam(request(), f.options)).status, 'PLAN_NOT_DRAFT');
});

test('Coordinator HTTP review and approval/rejection satisfy the graduation-plan comment without exposing drafts', async () => {
  let plan = draft(), req = request(), failStorage = false;
  const records = [{ student: STUDENT, courseCode: 'A', status: 'failed', academicYear: '2034-2035', term: 'Winter', grade: 'F' }];
  const catalogue = [
    { code: 'A', name: 'A course', creditHours: 4, offeringSeason: 'Winter', prerequisites: ['B'], major: 'CS' },
    { code: 'B', name: 'B course', creditHours: 4, offeringSeason: 'Summer', prerequisites: [], major: 'CS' },
  ];
  const calendar = [
    { _id: 'winter', name: 'Winter 2035', termStart: '2035-09-01', termEnd: '2036-01-31' },
    { _id: 'spring', name: 'Spring 2036', termStart: '2036-02-01', termEnd: '2036-06-30' },
    { _id: 'summer', name: 'Summer 2036', termStart: '2036-07-01', termEnd: '2036-08-31' },
  ];
  const matches = (object, filter) => object && Object.entries(filter).every(([key, value]) => {
    if (key === 'decisionValidation.status') return object.decisionValidation?.status === value;
    if (value && typeof value === 'object' && !(value instanceof Date) && ('$exists' in value || '$ne' in value)) return object[key] != null;
    return String(object[key]) === String(value);
  });
  const session = { withTransaction: async work => work(), endSession: async () => {} };
  process.env.JWT_SECRET = randomBytes(32).toString('hex'); process.env.JWT_EXPIRES_IN = '1h';
  mock.method(mongoose, 'startSession', async () => session);
  mock.method(RevokedToken, 'exists', async () => null);
  mock.method(User, 'findById', id => query({ _id: id, role: id === COORD ? 'COORDINATOR' : 'ADVISOR', email: 'staff@guc.edu.eg', accountStatus: 'ACTIVE', advisingStatus: 'ACTIVE' }));
  mock.method(Student, 'findById', () => query({ _id: STUDENT, role: 'ADVISING_STUDENT', type: 'Advising', email: 'student@student.guc.edu.eg', accountStatus: 'ACTIVE', major: 'CS', faculty: 'MET', semester: 8, gpa: 2, standing: 'Good Academic Standing' }));
  mock.method(Student, 'exists', async () => ({ _id: STUDENT }));
  mock.method(Course, 'exists', async () => true); mock.method(Course, 'find', () => query(catalogue));
  mock.method(CourseRecord, 'find', filter => query(filter.status === 'passed' ? [] : records));
  mock.method(CourseOffering, 'find', () => query([])); mock.method(StudentSchedule, 'findOne', () => query(null));
  mock.method(StudentSchedule, 'find', () => query([]));
  mock.method(ExtraHoursRequest, 'find', () => query([]));
  mock.method(AcademicTerm, 'find', () => query(calendar)); mock.method(AcademicTerm, 'findOne', () => query(null));
  mock.method(GraduationPlan, 'findOne', filter => query(matches(plan, filter) ? structuredClone(plan) : null));
  mock.method(GraduationPlan, 'updateOne', async (filter, update, options) => {
    assert.equal(options.session, session); assert.equal(options.timestamps, false);
    if (!matches(plan, filter)) return { matchedCount: 0 };
    plan.__v += update.$inc.__v; return { matchedCount: 1 };
  });
  mock.method(GraduationPlan, 'findOneAndUpdate', async (filter, update) => {
    if (!matches(plan, filter)) return null; Object.assign(plan, update.$set); return structuredClone(plan);
  });
  mock.method(ExitExamRequest, 'find', () => query([{ ...req, eligibilityEvidence: { assignments: ['PRIVATE'] }, decisionValidation: { assignments: ['PRIVATE'] } }]));
  mock.method(ExitExamRequest, 'findById', () => {
    if (failStorage) throw Error('private storage diagnostics');
    return query(structuredClone({ ...req, eligibilityEvidence: { assignments: ['PRIVATE'] } }));
  });
  mock.method(ExitExamRequest, 'findOne', filter => query(matches(req, filter) ? structuredClone(req) : null));
  mock.method(ExitExamRequest, 'findOneAndUpdate', async (filter, update, options) => {
    if (!matches(req, filter)) return null;
    if (update.$set.status === 'Approved') assert.equal(options.session, session);
    Object.assign(req, update.$set); return structuredClone(req);
  });
  const app = express(); app.use(express.json()); app.use('/exit-exams', reviewRouter); app.use('/plans', planRouter);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const send = (path, body, id = COORD, role = 'COORDINATOR') => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt.sign({ id, role }, process.env.JWT_SECRET, { expiresIn: '1h' }) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const path = '/exit-exams/' + REQUEST, choose = path + '/decision';
  const approve = { decision: 'Approved', responseNote: 'No valid repeat placement exists.' };
  const submit = () => send(`/plans/${STUDENT}/plans/${PLAN}/submit`, {}, ADVISOR, 'ADVISOR');
  try {
    for (const [id, role] of [[ADVISOR, 'ADVISOR'], [STUDENT, 'ADVISING_STUDENT']]) assert.equal((await send(choose, approve, id, role)).status, 403);
    for (const invalid of [{ decision: 'Pending', responseNote: 'note' }, { decision: 'Approved', responseNote: '  ' }, { decision: 'Rejected', responseNote: 'x'.repeat(2001) }]) assert.equal((await send(choose, invalid)).status, 400);
    assert.equal((await send('/exit-exams/invalid/decision', approve)).status, 400);
    const list = await send('/exit-exams?studentId=' + STUDENT); const listText = await list.text();
    assert.equal(list.status, 200); assert.ok(!listText.includes('PRIVATE')); assert.ok(!listText.includes('eligibilityEvidence'));
    const review = await send(path); const view = await review.json();
    assert.equal(view.data.eligibility.eligible, true); assert.deepEqual(Object.keys(view.data.eligibility).sort(), ['eligible', 'message', 'status']);
    assert.equal(view.data.request.graduationPlan, undefined); assert.equal(view.data.request.eligibilityEvidence, undefined);
    assert.equal((await submit()).status, 422); // Pending grants no exemption.
    const approved = await send(choose, { ...approve, decidedBy: OTHER, decisionValidation: { status: 'forged' } });
    assert.equal(approved.status, 200); assert.equal(req.decidedBy, COORD); assert.equal(req.status, 'Approved');
    assert.equal(req.decisionValidation.status, 'ELIGIBLE'); assert.equal(plan.status, 'Draft');
    const decidedAt = req.decidedAt;
    assert.equal((await send(choose, approve)).status, 200); assert.equal(req.decidedAt, decidedAt);
    assert.equal((await send(choose, { decision: 'Rejected', responseNote: 'Overwrite' })).status, 409);
    assert.equal((await submit()).status, 200); assert.equal(plan.status, 'Submitted');
    assert.equal(plan.submissionValidation.exitExam.courseCode, 'A'); assert.equal(records[0].status, 'failed');
    plan = draft(); req = request();
    const rejected = await send(choose, { decision: 'Rejected', responseNote: 'Place the course in a valid term.' });
    assert.equal(rejected.status, 200); assert.equal(req.status, 'Rejected'); assert.equal((await submit()).status, 422);
    // After the curriculum is legitimately updated, a valid repeat placement
    // can submit without an exit-exam exception, satisfying the Excel comment.
    catalogue[1].offeringSeason = 'Spring'; plan.assignments[0].term = 'Spring'; plan.assignments.push({ courseCode: 'A', term: 'Summer' });
    assert.equal((await submit()).status, 200); assert.equal(plan.submissionValidation.exitExam, undefined);
    failStorage = true; const failure = await send(path);
    assert.equal(failure.status, 500); assert.ok(!(await failure.text()).includes('private storage diagnostics'));
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); mock.restoreAll(); }
});
